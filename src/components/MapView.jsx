import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { MapPin, MousePointer2, Search, Store, LoaderCircle, MapPinned } from 'lucide-react';
import 'leaflet/dist/leaflet.css';

function ChangeView({ place }) {
  const map = useMap();
  useEffect(() => {
    if (place?.lat != null && place?.lng != null) {
      map.flyTo([Number(place.lat), Number(place.lng)], Math.max(map.getZoom(), 12), { duration: 0.65 });
    }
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
  const [searchMessage, setSearchMessage] = useState('');
  const [query, setQuery] = useState('');
  const [locationQuery, setLocationQuery] = useState('');
  const [locationResults, setLocationResults] = useState([]);
  const [geocodeLoading, setGeocodeLoading] = useState(false);
  const [osmCandidates, setOsmCandidates] = useState([]);
  const [osmLoading, setOsmLoading] = useState(false);
  const [flyCenter, setFlyCenter] = useState(null);

  const onBoundsChange = useCallback((nextBounds, nextZoom) => {
    setBounds(nextBounds);
    setZoom(nextZoom);
  }, []);

  useEffect(() => {
    if (pickMode) {
      setSearchMessage('Перемести карту к нужному городу, приблизь район и нажми «Найти здесь».');
    } else {
      setSearchMessage('');
      setQuery('');
      setLocationQuery('');
      setLocationResults([]);
      setOsmCandidates([]);
    }
  }, [pickMode]);

  const existingKeys = useMemo(() => new Set(restaurants.map(place =>
    place.source && place.source_id ? `${place.source}:${place.source_id}` : ''
  )), [restaurants]);

  const filteredOsmCandidates = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('ru');
    return osmCandidates.filter(place => {
      if (!term) return true;
      return [place.name, place.address, place.city, place.region]
        .some(value => String(value || '').toLocaleLowerCase('ru').includes(term));
    });
  }, [osmCandidates, query]);

  const searchLocation = useCallback(async () => {
    const term = locationQuery.trim();
    if (term.length < 2) {
      setSearchMessage('Введи название города или района.');
      return;
    }
    setGeocodeLoading(true);
    setLocationResults([]);
    setSearchMessage('');
    try {
      const response = await fetch(`/api/geocode?q=${encodeURIComponent(term)}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось найти это место');
      const results = Array.isArray(payload.results) ? payload.results : [];
      setLocationResults(results);
      if (!results.length) setSearchMessage('Место не найдено. Попробуй другое написание.');
    } catch (error) {
      setSearchMessage(error.message || 'Поиск города временно недоступен.');
    } finally {
      setGeocodeLoading(false);
    }
  }, [locationQuery]);

  const chooseLocation = useCallback(place => {
    setFlyCenter([Number(place.lat), Number(place.lng)]);
    setLocationQuery(place.name);
    setLocationResults([]);
    setOsmCandidates([]);
    setSearchMessage(`Карта перемещена: ${place.label || place.name}. Теперь нажми «Найти здесь».`);
  }, []);

  const findOsmRestaurants = useCallback(async () => {
    if (!bounds || zoom < 11) {
      setSearchMessage('Приблизь карту до города или района — тогда можно искать рестораны в этой области.');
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
      const places = Array.isArray(payload.places) ? payload.places : [];
      setOsmCandidates(places);
      setSearchMessage(places.length
        ? `Найдено ${places.length} точек в этой области. Выбери ресторан в списке или нажми на метку карты.`
        : 'В этой области OpenStreetMap пока не содержит отмеченных ресторанов сети. Можно открыть официальную карту или выбрать точку вручную.');
    } catch (error) {
      setSearchMessage(error.message || 'Поиск OpenStreetMap временно недоступен. Попробуй ещё раз.');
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
      position => {
        setFlyCenter([position.coords.latitude, position.coords.longitude]);
        setSearchMessage('Карта перемещена к твоему местоположению. Нажми «Найти здесь», чтобы загрузить рестораны рядом.');
      },
      () => setSearchMessage('Не удалось определить местоположение. Разреши доступ к геолокации в браузере.'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  }, []);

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
      {pickMode && filteredOsmCandidates.map(place =>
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
        <div><b>Выбрать ресторан</b><small>OpenStreetMap · точки в видимой области карты</small></div>
        <span className="map-picker-count">{osmCandidates.length ? osmCandidates.length.toLocaleString('ru-RU') : '—'}</span>
      </div>
      <div className="map-city-search">
        <MapPin size={15} />
        <input value={locationQuery} onChange={event => setLocationQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); searchLocation(); } }}
          placeholder="Найти город или район…" />
        <button type="button" onClick={searchLocation} disabled={geocodeLoading} aria-label="Найти место">
          {geocodeLoading ? <LoaderCircle className="spin" size={15} /> : <Search size={15} />}
        </button>
      </div>
      {locationResults.length > 0 && <div className="map-picker-results map-location-results">
        {locationResults.map(place => <button type="button" key={place.id} className="map-picker-result"
          onClick={() => chooseLocation(place)}>
          <span className="map-picker-result-icon"><MapPin size={15} /></span>
          <span className="map-picker-result-copy"><b>{place.name}</b><small>{place.label}</small></span>
          <span className="map-picker-result-status">Перейти</span>
        </button>)}
      </div>}
      <div className="map-picker-message">
        Каталог сети отвечает HTTP 403 для сторонних приложений. Поэтому точки ищем в OpenStreetMap; там могут быть не все рестораны.
      </div>
      <div className="map-city-search">
        <Search size={15} />
        <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Фильтр найденных ресторанов…" />
        {query && <button type="button" onClick={() => setQuery('')} aria-label="Очистить фильтр">×</button>}
      </div>
      <div className="map-picker-results">
        {osmLoading && <div className="map-picker-empty"><LoaderCircle className="spin" size={18} /> Ищем рестораны в OpenStreetMap…</div>}
        {!osmLoading && osmCandidates.length === 0 && <div className="map-picker-empty">Приблизь карту к городу или району и нажми «Найти здесь».</div>}
        {!osmLoading && osmCandidates.length > 0 && filteredOsmCandidates.length === 0 && <div className="map-picker-empty">По этому фильтру ничего не найдено.</div>}
        {!osmLoading && filteredOsmCandidates.slice(0, 60).map(place => {
          const osmId = `${place.osm_type || 'node'}:${place.osm_id}`;
          const alreadyAdded = existingKeys.has(`osm:${osmId}`);
          return <button type="button" key={osmId} className={`map-picker-result ${alreadyAdded ? 'already-added' : ''}`}
            onClick={() => !alreadyAdded && selectOsmPlace(place)} disabled={alreadyAdded}>
            <span className="map-picker-result-icon"><Store size={15} /></span>
            <span className="map-picker-result-copy"><b>{place.name}</b><small>{[place.city, place.address, place.region].filter(Boolean).join(' · ') || 'Адрес не указан'}</small></span>
            {alreadyAdded ? <span className="map-picker-result-status">В вашей карте</span> : <span className="map-picker-result-add">+</span>}
          </button>;
        })}
        {!osmLoading && filteredOsmCandidates.length > 60 && <div className="map-picker-empty">Показаны первые 60 результатов. Уточни поиск.</div>}
      </div>
      {searchMessage && <div className="map-picker-message">{searchMessage}</div>}
      <div className="map-picker-bottom">
        <button className="map-picker-secondary" onClick={locateMe} type="button"><MapPinned size={14} /> Рядом со мной</button>
        <button className="map-picker-secondary" onClick={findOsmRestaurants} type="button" disabled={osmLoading || zoom < 11}>
          {osmLoading ? <LoaderCircle size={14} className="spin" /> : <Search size={14} />}
          Найти здесь
        </button>
      </div>
      <a className="map-picker-official-link" href="https://vkusnoitochka.ru/restaurants" target="_blank" rel="noreferrer">Открыть официальную карту сети ↗</a>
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
