import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { MapPin, MousePointer2, Search, Crosshair, Store, LoaderCircle } from 'lucide-react';
import 'leaflet/dist/leaflet.css';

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
    if (center) map.flyTo(center, 13, { duration: 0.8 });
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
  const [candidates, setCandidates] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState('');
  const [locationQuery, setLocationQuery] = useState('');
  const [geocoding, setGeocoding] = useState(false);
  const [flyCenter, setFlyCenter] = useState(null);

  const onBoundsChange = useCallback((nextBounds, nextZoom) => {
    setBounds(nextBounds);
    setZoom(nextZoom);
  }, []);

  const findRestaurants = useCallback(async () => {
    if (!bounds || zoom < 11) {
      setSearchMessage('Приблизь карту до нужного города, затем нажми поиск.');
      return;
    }
    setSearching(true);
    setSearchMessage('');
    try {
      const params = new URLSearchParams({
        south: bounds.south.toFixed(5), west: bounds.west.toFixed(5),
        north: bounds.north.toFixed(5), east: bounds.east.toFixed(5)
      });
      const response = await fetch(`/api/places?${params.toString()}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось найти рестораны');
      setCandidates(payload.places || []);
      setSearchMessage(payload.places?.length
        ? `Найдено: ${payload.places.length}. Нажми на оранжевую метку нужного ресторана.`
        : 'В этой области пока нет отмеченных в OpenStreetMap ресторанов сети.');
    } catch (error) {
      setSearchMessage(error.message || 'Ошибка поиска. Попробуй ещё раз.');
    } finally {
      setSearching(false);
    }
  }, [bounds, zoom]);

  const findLocation = useCallback(async event => {
    event.preventDefault();
    const query = locationQuery.trim();
    if (query.length < 2) return;
    setGeocoding(true);
    setSearchMessage('');
    try {
      const response = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось найти место');
      setFlyCenter([Number(payload.lat), Number(payload.lon)]);
      setCandidates([]);
      setSearchMessage(`Карта перемещена: ${payload.displayName}`);
    } catch (error) {
      setSearchMessage(error.message || 'Не удалось найти город');
    } finally {
      setGeocoding(false);
    }
  }, [locationQuery]);

  const locateMe = useCallback(() => {
    if (!navigator.geolocation) {
      setSearchMessage('Геолокация не поддерживается этим браузером.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      position => {
        setFlyCenter([position.coords.latitude, position.coords.longitude]);
        setCandidates([]);
        setSearchMessage('Карта перемещена к вашему местоположению.');
      },
      () => setSearchMessage('Не удалось определить местоположение. Разреши доступ к геолокации в браузере.'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  }, []);

  const candidateIds = useMemo(() => new Set(restaurants.map(r =>
    r.osm_id ? `${r.osm_type || 'node'}-${r.osm_id}` : ''
  )), [restaurants]);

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
      {pickMode && candidates.filter(item => !candidateIds.has(`${item.osm_type}-${item.osm_id}`)).map(place =>
        <Marker
          key={`${place.osm_type}-${place.osm_id}`}
          position={[Number(place.lat), Number(place.lng)]}
          icon={candidateIcon}
          eventHandlers={{ click: event => {
            L.DomEvent.stopPropagation(event.originalEvent);
            onPick(place);
          }}}
        />
      )}
    </MapContainer>

    {pickMode && <div className="map-picker-panel">
      <form className="map-city-search" onSubmit={findLocation}>
        <Search size={15} />
        <input value={locationQuery} onChange={event => setLocationQuery(event.target.value)} placeholder="Найти город или адрес…" />
        <button type="submit" disabled={geocoding}>{geocoding ? <LoaderCircle size={15} className="spin" /> : 'Найти'}</button>
      </form>
      <div className="map-picker-actions">
        <button className="map-picker-secondary" onClick={locateMe} type="button"><Crosshair size={14} /> Рядом со мной</button>
        <button className="map-picker-primary" onClick={findRestaurants} type="button" disabled={searching || zoom < 11}>
          {searching ? <LoaderCircle size={14} className="spin" /> : <Store size={14} />}
          {searching ? 'Ищем…' : 'Найти маки здесь'}
        </button>
      </div>
      <div className="map-picker-message">
        {searchMessage || (zoom < 11 ? 'Найди город и приблизь карту, чтобы показать рестораны.' : 'Покажем рестораны в видимой области карты.')}
      </div>
      <a href="https://vkusnoitochka.ru/restaurants" target="_blank" rel="noreferrer">Открыть официальную карту сети ↗</a>
    </div>}

    {pickMode && <div className="map-pick-hint"><MousePointer2 size={15} /> Нажми на метку «🍟», чтобы выбрать ресторан. Можно поставить точку вручную.</div>}
    {!pickMode && <div className="map-legend">
      <span><i className="legend-dot visited" /> Отмечено</span>
      <span><i className="legend-dot both" /> Были оба</span>
      <span><i className="legend-dot empty" /> Ещё нет</span>
    </div>}
    <div className="map-brand"><MapPin size={13} /> OPENSTREETMAP</div>
  </div>;
}
