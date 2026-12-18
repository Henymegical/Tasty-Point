import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { MapPin, MousePointer2, Search, Store, LoaderCircle, MapPinned, ListFilter } from 'lucide-react';
import 'leaflet/dist/leaflet.css';

let catalogCache = null;
let catalogRequest = null;

function ChangeView({ place }) {
  const map = useMap();
  useEffect(() => {
    if (place?.lat != null && place?.lng != null) map.flyTo([Number(place.lat), Number(place.lng)], Math.max(map.getZoom(), 12), { duration: 0.65 });
  }, [place?.id, place?.lat, place?.lng, map]);
  return null;
}

function FlyToCenter({ center }) {
  const map = useMap();
  useEffect(() => {
    if (center) map.flyTo(center, 14, { duration: 0.8 });
  }, [center, map]);
  return null;
}

function MapBoundsReporter({ onChange }) {
  const map = useMap();
  const report = useCallback(() => {
    const bounds = map.getBounds();
    onChange({
      south: bounds.getSouth(), west: bounds.getWest(),
      north: bounds.getNorth(), east: bounds.getEast()
    }, map.getZoom());
  }, [map, onChange]);
  useMapEvents({ moveend: report, zoomend: report });
  useEffect(() => { report(); }, [report]);
  return null;
}

function MapClick({ pickMode, onPick }) {
  useMapEvents({
    click(event) {
      if (pickMode) onPick({ lat: Number(event.latlng.lat.toFixed(6)), lng: Number(event.latlng.lng.toFixed(6)) });
    }
  });
  return null;
}

function markerIcon(status, active) {
  const tone = status === 'both' ? 'both' : status === 'visited' ? 'visited' : 'empty';
  return L.divIcon({
    className: 'leaflet-our-marker-wrap',
    html: `<div class="our-marker ${tone} ${active ? 'active' : ''}"><span>✦</span></div>`,
    iconSize: [30, 38],
    iconAnchor: [15, 34]
  });
}

const candidateIcon = L.divIcon({
  className: 'official-candidate-wrap',
  html: '<div class="official-candidate-marker">🍟</div>',
  iconSize: [38, 38],
  iconAnchor: [19, 19]
});

const osmCandidateIcon = L.divIcon({
  className: 'osm-candidate-wrap',
  html: '<div class="osm-candidate-marker"><span>🍟</span></div>',
  iconSize: [38, 38],
  iconAnchor: [19, 19]
});

export default function MapView({ restaurants, visits, members, selectedId, onSelect, pickMode, onPick }) {
  const center = [60, 100];
  const selectedPlace = restaurants.find(item => item.id === selectedId);
  const [bounds, setBounds] = useState(null);
  const [zoom, setZoom] = useState(3);
  const [catalog, setCatalog] = useState(catalogCache?.restaurants || []);
  const [cities, setCities] = useState(catalogCache?.cities || []);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [searchMessage, setSearchMessage] = useState('');
  const [query, setQuery] = useState('');
  const [cityId, setCityId] = useState('');
  const [osmCandidates, setOsmCandidates] = useState([]);
  const [osmLoading, setOsmLoading] = useState(false);
  const [flyCenter, setFlyCenter] = useState(null);

  const onBoundsChange = useCallback((nextBounds, nextZoom) => {
    setBounds(nextBounds);
    setZoom(nextZoom);
  }, []);

  useEffect(() => {
    if (!pickMode) return;
    let alive = true;
    if (catalogCache) {
      setCatalog(catalogCache.restaurants || []);
      setCities(catalogCache.cities || []);
      return () => { alive = false; };
    }
    if (!catalogRequest) {
      catalogRequest = fetch('/api/catalog')
        .then(async response => {
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error || 'Не удалось загрузить каталог сети');
          catalogCache = payload;
          return payload;
        })
        .finally(() => { catalogRequest = null; });
    }
    setCatalogLoading(true);
    setCatalogError('');
    catalogRequest.then(payload => {
      if (!alive) return;
      setCatalog(payload.restaurants || []);
      setCities(payload.cities || []);
    }).catch(error => {
      if (!alive) return;
      setCatalogError(error.message || 'Каталог сети сейчас недоступен');
    }).finally(() => {
      if (alive) setCatalogLoading(false);
    });
    return () => { alive = false; };
  }, [pickMode]);

  const existingKeys = useMemo(() => new Set(restaurants.map(place =>
    place.source && place.source_id ? `${place.source}:${place.source_id}` : ''
  )), [restaurants]);

  const filteredCatalog = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('ru');
    return catalog.filter(place => {
      if (cityId && String(place.city_id || '') !== cityId) return false;
      if (!term) return true;
      return [place.name, place.address, place.city, place.region]
        .some(value => String(value || '').toLocaleLowerCase('ru').includes(term));
    });
  }, [catalog, query, cityId]);

  const selectCatalogPlace = useCallback(place => {
    if (place.lat == null || place.lng == null) {
      setSearchMessage('У этой точки в официальном каталоге нет координат. Попробуй найти её в OpenStreetMap.');
      return;
    }
    setFlyCenter([Number(place.lat), Number(place.lng)]);
    onPick({
      ...place,
      source: 'vkusno',
      source_id: String(place.source_id || place.id),
      lat: Number(place.lat),
      lng: Number(place.lng)
    });
  }, [onPick]);

  const findOsmRestaurants = useCallback(async () => {
    if (!bounds || zoom < 11) {
      setSearchMessage('Для резервного поиска OSM приблизь карту до города или района.');
      return;
    }
    setOsmLoading(true);
    setSearchMessage('');
    try {
      const params = new URLSearchParams({
        south: bounds.south.toFixed(5), west: bounds.west.toFixed(5),
        north: bounds.north.toFixed(5), east: bounds.east.toFixed(5)
      });
      const response = await fetch(`/api/places?${params.toString()}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось найти рестораны в OpenStreetMap');
      setOsmCandidates(payload.places || []);
      setSearchMessage(payload.places?.length
        ? `В OpenStreetMap найдено: ${payload.places.length}. Выбери точку на карте или в списке.`
        : 'В этой области OSM не содержит отмеченных ресторанов сети.');
    } catch (error) {
      setSearchMessage(error.message || 'Резервный поиск временно недоступен.');
    } finally {
      setOsmLoading(false);
    }
  }, [bounds, zoom]);

  const selectOsmPlace = useCallback(place => {
    if (place.lat == null || place.lng == null) return;
    setFlyCenter([Number(place.lat), Number(place.lng)]);
    onPick({
      ...place,
      source: 'osm',
      source_id: `${place.osm_type || 'node'}:${place.osm_id}`
    });
  }, [onPick]);

  const locateMe = useCallback(() => {
    if (!navigator.geolocation) {
      setSearchMessage('Геолокация не поддерживается этим браузером.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      position => setFlyCenter([position.coords.latitude, position.coords.longitude]),
      () => setSearchMessage('Не удалось определить местоположение. Разреши доступ к геолокации в браузере.'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  }, []);

  const selectedCityCenter = useMemo(() => cityId
    ? filteredCatalog.find(place => place.lat != null && place.lng != null)
    : null, [cityId, filteredCatalog]);

  useEffect(() => {
    if (selectedCityCenter) setFlyCenter([Number(selectedCityCenter.lat), Number(selectedCityCenter.lng)]);
  }, [selectedCityCenter]);

  const mapCandidates = filteredCatalog.filter(place =>
    bounds && zoom >= 6 &&
    place.lat != null && place.lng != null &&
    Number(place.lat) >= bounds.south && Number(place.lat) <= bounds.north &&
    Number(place.lng) >= bounds.west && Number(place.lng) <= bounds.east &&
    !existingKeys.has(`vkusno:${place.source_id || place.id}`)
  ).slice(0, 150);

  return <div className={pickMode ? 'map-shell pick-mode' : 'map-shell'}>
    <MapContainer center={center} zoom={3} minZoom={2} maxZoom={19} scrollWheelZoom preferCanvas>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapBoundsReporter onChange={onBoundsChange} />
      <MapClick pickMode={pickMode} onPick={onPick} />
      <ChangeView place={selectedPlace} />
      <FlyToCenter center={flyCenter} />
      {restaurants.filter(item => item.lat != null && item.lng != null).map(place => {
        const ids = new Set(visits.filter(v => v.restaurant_id === place.id).map(v => v.user_id));
        const status = ids.size > 1 ? 'both' : ids.size ? 'visited' : 'empty';
        return <Marker
          key={place.id}
          position={[Number(place.lat), Number(place.lng)]}
          icon={markerIcon(status, selectedId === place.id)}
          eventHandlers={{ click: () => onSelect(place.id) }}
        />;
      })}
      {pickMode && mapCandidates.map(place =>
        <Marker
          key={`vkusno-${place.id}`}
          position={[Number(place.lat), Number(place.lng)]}
          icon={candidateIcon}
          eventHandlers={{ click: event => {
            L.DomEvent.stopPropagation(event.originalEvent);
            selectCatalogPlace(place);
          }}}
        />
      )}
      {pickMode && osmCandidates.filter(place => !existingKeys.has(`osm:${place.osm_type || 'node'}:${place.osm_id}`)).map(place =>
        <Marker
          key={`osm-${place.osm_type}-${place.osm_id}`}
          position={[Number(place.lat), Number(place.lng)]}
          icon={osmCandidateIcon}
          eventHandlers={{ click: event => {
            L.DomEvent.stopPropagation(event.originalEvent);
            selectOsmPlace(place);
          }}}
        />
      )}
    </MapContainer>

    {pickMode && <div className="map-picker-panel">
      <div className="map-picker-heading">
        <div><b>Найти ресторан</b><small>Официальный каталог «Вкусно — и точка»</small></div>
        <span className="map-picker-count">{catalogLoading ? '…' : catalog.length ? catalog.length.toLocaleString('ru-RU') : '—'}</span>
      </div>
      <div className="map-city-search">
        <Search size={15} />
        <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Город, адрес или ресторан…" autoFocus />
        {query && <button type="button" onClick={() => setQuery('')} aria-label="Очистить поиск">×</button>}
      </div>
      <label className="map-city-filter"><ListFilter size={13} />
        <select value={cityId} onChange={event => setCityId(event.target.value)}>
          <option value="">Все города</option>
          {cities.map(city => <option key={city.id} value={String(city.id)}>{city.name}</option>)}
        </select>
      </label>
      <div className="map-picker-results">
        {catalogLoading && <div className="map-picker-empty"><LoaderCircle className="spin" size={18} /> Загружаем официальный каталог…</div>}
        {!catalogLoading && catalogError && <div className="map-picker-empty"><b>Каталог сети временно недоступен</b><small>{catalogError}</small></div>}
        {!catalogLoading && !catalogError && filteredCatalog.length === 0 && <div className="map-picker-empty">В каталоге нет совпадений. Попробуй другое написание.</div>}
        {!catalogLoading && filteredCatalog.slice(0, 60).map(place => {
          const alreadyAdded = existingKeys.has(`vkusno:${place.source_id || place.id}`);
          return <button type="button" key={place.id} className={`map-picker-result ${alreadyAdded ? 'already-added' : ''}`}
            onClick={() => !alreadyAdded && selectCatalogPlace(place)} disabled={alreadyAdded || place.lat == null || place.lng == null}>
            <span className="map-picker-result-icon"><Store size={15} /></span>
            <span className="map-picker-result-copy"><b>{place.name}</b><small>{[place.city, place.address].filter(Boolean).join(' · ') || 'Адрес не указан'}</small></span>
            {alreadyAdded ? <span className="map-picker-result-status">В вашей карте</span> : place.lat == null ? <span className="map-picker-result-status">Нет координат</span> : <span className="map-picker-result-add">+</span>}
          </button>;
        })}
        {!catalogLoading && filteredCatalog.length > 60 && <div className="map-picker-empty">Показаны первые 60 результатов. Уточни поиск, чтобы сузить список.</div>}
      </div>
      {searchMessage && <div className="map-picker-message">{searchMessage}</div>}
      <div className="map-picker-bottom">
        <button className="map-picker-secondary" onClick={locateMe} type="button"><MapPinned size={14} /> Рядом со мной</button>
        <button className="map-picker-secondary" onClick={findOsmRestaurants} type="button" disabled={osmLoading || zoom < 11}>
          {osmLoading ? <LoaderCircle size={14} className="spin" /> : <Search size={14} />}
          Поиск в OSM
        </button>
      </div>
      <a className="map-picker-official-link" href="https://vkusnoitochka.ru/restaurants" target="_blank" rel="noreferrer">Официальная карта сети ↗</a>
    </div>}

    {pickMode && <div className="map-pick-hint"><MousePointer2 size={15} /> Выбери ресторан в списке или нажми на 🍟-метку. Для ручной точки — клик по карте.</div>}
    {!pickMode && <div className="map-legend">
      <span><i className="legend-dot visited" /> Отмечено</span>
      <span><i className="legend-dot both" /> Были оба</span>
      <span><i className="legend-dot empty" /> Ещё нет</span>
    </div>}
    <div className="map-brand"><MapPin size={13} /> OPENSTREETMAP</div>
  </div>;
}
