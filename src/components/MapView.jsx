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
      south: bounds.getSouth(),
      west: bounds.getWest(),
      north: bounds.getNorth(),
      east: bounds.getEast()
    }, map.getZoom());
  }, [map, onChange]);
  useMapEvents({ moveend: report, zoomend: report });
  useEffect(() => { report(); }, [report]);
  return null;
}

function MapClick({ pickMode, onPick }) {
  useMapEvents({
    click(event) {
      if (pickMode) {
        onPick({
          lat: Number(event.latlng.lat.toFixed(6)),
          lng: Number(event.latlng.lng.toFixed(6))
        });
      }
    }
  });
  return null;
}

function displayCandidateName(name) {
  return !name || /вкусно\\s*(?:[—–-]\\s*)?и\\s*точка/i.test(name) ? 'Мака' : name;
}

function markerIcon(status, active) {
  return L.divIcon({
    className: 'leaflet-our-marker-wrap',
    html: `<div class="our-marker ${status} ${active ? 'active' : ''}"><span>•</span></div>`,
    iconSize: [34, 42],
    iconAnchor: [17, 37]
  });
}

const candidateIcon = L.divIcon({
  className: 'osm-candidate-wrap',
  html: '<div class="osm-candidate-marker"><span>🍟</span></div>',
  iconSize: [38, 38],
  iconAnchor: [19, 19]
});

export default function MapView({ restaurants, visibleRestaurants, visits, members, currentUserId, selectedId, onSelect, pickMode, onPick }) {
  const selectedPlace = restaurants.find(item => item.id === selectedId);
  const [bounds, setBounds] = useState(null);
  const [zoom, setZoom] = useState(4);
  const [query, setQuery] = useState('');
  const [osmCandidates, setOsmCandidates] = useState([]);
  const [osmLoading, setOsmLoading] = useState(false);
  const [reverseLoading, setReverseLoading] = useState(false);
  const [searchMessage, setSearchMessage] = useState('');
  const [flyCenter, setFlyCenter] = useState(null);

  const onBoundsChange = useCallback((nextBounds, nextZoom) => {
    setBounds(nextBounds);
    setZoom(nextZoom);
  }, []);

  useEffect(() => {
    if (pickMode) {
      setSearchMessage('Приблизь карту к району и нажми «Найти маки здесь» или выбери точку вручную.');
    } else {
      setQuery('');
      setOsmCandidates([]);
      setSearchMessage('');
    }
  }, [pickMode]);

  const existingKeys = useMemo(() => new Set(restaurants.map(place =>
    place.source && place.source_id ? `${place.source}:${place.source_id}` : ''
  )), [restaurants]);

  const filteredCandidates = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('ru');
    if (!term) return osmCandidates;
    return osmCandidates.filter(place =>
      [place.name, place.address, place.city, place.region]
        .some(value => String(value || '').toLocaleLowerCase('ru').includes(term))
    );
  }, [osmCandidates, query]);

  const completePick = useCallback(async place => {
    const selected = { ...place };
    if (selected.lat == null || selected.lng == null) return;
    setReverseLoading(true);
    setSearchMessage('Определяем адрес…');
    try {
      if (!selected.address || !selected.city) {
        const params = new URLSearchParams({ lat: String(selected.lat), lon: String(selected.lng) });
        const response = await fetch(`/api/reverse?${params.toString()}`);
        if (response.ok) {
          const payload = await response.json();
          selected.address = selected.address || payload.address || '';
          selected.city = selected.city || payload.city || '';
          selected.region = selected.region || payload.region || '';
          selected.osm_type = selected.osm_type || payload.osm_type || '';
          selected.osm_id = selected.osm_id || payload.osm_id || '';
        }
      }
    } catch {
      // A point can still be saved by its coordinates if reverse geocoding is unavailable.
    } finally {
      setReverseLoading(false);
    }
    onPick({
      ...selected,
      name: selected.name || 'Мака',
      source: selected.source || (selected.osm_id ? 'osm' : 'manual'),
      source_id: selected.source_id || (selected.osm_id
        ? `${selected.osm_type || 'node'}:${selected.osm_id}`
        : `coord:${Number(selected.lat).toFixed(5)}:${Number(selected.lng).toFixed(5)}`)
    });
  }, [onPick]);

  const handleMapPick = useCallback(point => {
    completePick({ ...point, name: 'Мака', source: 'manual' });
  }, [completePick]);

  const findOsmRestaurants = useCallback(async () => {
    if (!bounds || zoom < 11) {
      setSearchMessage('Приблизь карту до района, чтобы искать рестораны поблизости.');
      return;
    }
    setOsmLoading(true);
    setSearchMessage('');
    try {
      const params = new URLSearchParams({
        south: bounds.south.toFixed(5),
        west: bounds.west.toFixed(5),
        north: bounds.north.toFixed(5),
        east: bounds.east.toFixed(5)
      });
      const response = await fetch(`/api/places?${params.toString()}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Поиск временно недоступен');
      const places = Array.isArray(payload.places) ? payload.places : [];
      setOsmCandidates(places);
      setSearchMessage(places.length
        ? `Найдено точек: ${places.length}. Нажми на ресторан в списке или на метку.`
        : 'В этой области OSM пока не содержит отмеченных ресторанов сети. Можно поставить точку вручную.');
    } catch (error) {
      setSearchMessage(error.message || 'Не удалось связаться с OpenStreetMap.');
    } finally {
      setOsmLoading(false);
    }
  }, [bounds, zoom]);

  const selectOsmPlace = useCallback(place => {
    setFlyCenter([Number(place.lat), Number(place.lng)]);
    completePick({
      ...place,
      source: 'osm',
      source_id: `${place.osm_type || 'node'}:${place.osm_id}`
    });
  }, [completePick]);

  const locateMe = useCallback(() => {
    if (!navigator.geolocation) {
      setSearchMessage('Этот браузер не поддерживает определение местоположения.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      position => {
        setFlyCenter([position.coords.latitude, position.coords.longitude]);
        setSearchMessage('Переместил карту к тебе. Приблизь район и нажми «Найти маки здесь».');
      },
      () => setSearchMessage('Разреши доступ к местоположению в настройках браузера.'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  }, []);

  return <div className={pickMode ? 'map-shell pick-mode' : 'map-shell'}>
    <MapContainer center={[58, 50]} zoom={4} minZoom={2} maxZoom={19} zoomControl={false} scrollWheelZoom preferCanvas>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapBoundsReporter onChange={onBoundsChange} />
      <MapClick pickMode={pickMode} onPick={handleMapPick} />
      <ChangeView place={selectedPlace} />
      <FlyToCenter center={flyCenter} />

      {(visibleRestaurants || restaurants).filter(place => place.lat != null && place.lng != null).map(place => {
        const placeVisits = visits.filter(visit => visit.restaurant_id === place.id);
        const mine = placeVisits.some(visit => visit.user_id === currentUserId);
        const friend = placeVisits.some(visit => visit.user_id !== currentUserId);
        const status = mine && friend ? 'both' : mine ? 'mine' : friend ? 'friend' : 'empty';
        return <Marker
          key={place.id}
          position={[Number(place.lat), Number(place.lng)]}
          icon={markerIcon(status, selectedId === place.id)}
          eventHandlers={{ click: () => onSelect(place.id) }}
        />;
      })}

      {pickMode && filteredCandidates.map(place =>
        <Marker
          key={`osm-${place.osm_type}-${place.osm_id}`}
          position={[Number(place.lat), Number(place.lng)]}
          icon={candidateIcon}
          eventHandlers={{ click: event => {
            L.DomEvent.stopPropagation(event.originalEvent);
            selectOsmPlace(place);
          }}}
        />
      )}
    </MapContainer>

    {pickMode && <div className="map-picker-panel">
      <div className="map-picker-heading">
        <div><b>Добавить мак</b><small>Найди точку в OpenStreetMap или выбери её вручную</small></div>
        <span className="map-picker-count">{osmCandidates.length || ''}</span>
      </div>
      <div className="map-city-search">
        <Search size={15} />
        <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Фильтр найденных ресторанов…" />
        {query && <button type="button" onClick={() => setQuery('')} aria-label="Очистить фильтр">×</button>}
      </div>
      <div className="map-picker-results">
        {osmLoading && <div className="map-picker-empty"><LoaderCircle className="spin" size={18} /> Ищем рестораны…</div>}
        {!osmLoading && osmCandidates.length === 0 && <div className="map-picker-empty">Приблизь карту до нужного района и нажми «Найти маки здесь».</div>}
        {!osmLoading && osmCandidates.length > 0 && filteredCandidates.length === 0 && <div className="map-picker-empty">Ничего не найдено по этому фильтру.</div>}
        {!osmLoading && filteredCandidates.slice(0, 50).map(place => {
          const osmId = `${place.osm_type || 'node'}:${place.osm_id}`;
          const alreadyAdded = existingKeys.has(`osm:${osmId}`);
          return <button type="button" key={osmId} className={`map-picker-result ${alreadyAdded ? 'already-added' : ''}`}
            onClick={() => !alreadyAdded && selectOsmPlace(place)} disabled={alreadyAdded}>
            <span className="map-picker-result-icon"><Store size={15} /></span>
            <span className="map-picker-result-copy"><b>{displayCandidateName(place.name)}</b><small>{[place.address, place.city, place.region].filter(Boolean).join(' · ') || 'Адрес уточняется по карте'}</small></span>
            {alreadyAdded ? <span className="map-picker-result-status">Уже есть</span> : <span className="map-picker-result-add">+</span>}
          </button>;
        })}
        {!osmLoading && filteredCandidates.length > 50 && <div className="map-picker-empty">Показаны первые 50 результатов. Уточни поиск.</div>}
      </div>
      {searchMessage && <div className="map-picker-message">{searchMessage}</div>}
      <div className="map-picker-bottom">
        <button className="map-picker-secondary" onClick={locateMe} type="button"><MapPinned size={14} /> Моё местоположение</button>
        <button className="map-picker-secondary" onClick={findOsmRestaurants} type="button" disabled={osmLoading || zoom < 11}>
          {osmLoading ? <LoaderCircle size={14} className="spin" /> : <Search size={14} />}
          Найти маки здесь
        </button>
      </div>
      {reverseLoading && <div className="map-picker-message"><LoaderCircle className="spin" size={14} /> Определяем адрес выбранной точки…</div>}
      <a className="map-picker-official-link" href="https://vkusnoitochka.ru/restaurants" target="_blank" rel="noreferrer">Список ресторанов сети ↗</a>
    </div>}

    {pickMode && <div className="map-pick-hint"><MousePointer2 size={15} /> Нажми на карту, чтобы выбрать точку</div>}
    {!pickMode && <div className="map-legend">
      <span><i className="legend-dot mine" /> Мои</span>
      <span><i className="legend-dot friend" /> Друга</span>
      <span><i className="legend-dot both" /> Общие</span>
    </div>}
    <div className="map-brand"><MapPin size={13} /> OPENSTREETMAP</div>
  </div>;
}
