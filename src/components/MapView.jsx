import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { MapPin, MousePointer2 } from 'lucide-react';
import { YANDEX_API_KEY } from '../lib';
import 'leaflet/dist/leaflet.css';

function ChangeView({ place }) {
  const map = useMap();
  useEffect(() => {
    if (place?.lat != null && place?.lng != null) map.flyTo([Number(place.lat), Number(place.lng)], Math.max(map.getZoom(), 11), { duration: 0.65 });
  }, [place?.id, place?.lat, place?.lng, map]);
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

function loadYandexScript() {
  if (window.ymaps3?.ready) return Promise.resolve(window.ymaps3);
  if (window.__ourMacsYandexPromise) return window.__ourMacsYandexPromise;
  window.__ourMacsYandexPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://api-maps.yandex.ru/v3/?apikey=${encodeURIComponent(YANDEX_API_KEY)}&lang=ru_RU`;
    script.async = true;
    script.onload = async () => {
      try {
        await window.ymaps3.ready;
        resolve(window.ymaps3);
      } catch (error) { reject(error); }
    };
    script.onerror = () => reject(new Error('Не удалось загрузить Яндекс Карты'));
    document.head.appendChild(script);
  });
  return window.__ourMacsYandexPromise;
}

function YandexMap({ restaurants, visits, members, selectedId, onSelect, pickMode, onPick }) {
  const hostRef = useRef(null);
  const mapRef = useRef(null);
  const [error, setError] = useState('');
  const visible = useMemo(() => restaurants.filter(item => item.lat != null && item.lng != null), [restaurants]);
  const selectedPlace = visible.find(item => item.id === selectedId);

  useEffect(() => {
    let cancelled = false;
    let map;
    let listener;
    const markers = [];
    (async () => {
      try {
        const ymaps3 = await loadYandexScript();
        if (cancelled || !hostRef.current) return;
        const { YMap, YMapDefaultSchemeLayer, YMapDefaultFeaturesLayer, YMapMarker, YMapListener } = ymaps3;
        map = new YMap(hostRef.current, {
          location: { center: selectedPlace ? [Number(selectedPlace.lng), Number(selectedPlace.lat)] : [100, 60], zoom: selectedPlace ? 12 : 3 },
          showScaleInCopyrights: true
        });
        map.addChild(new YMapDefaultSchemeLayer({ theme: 'dark' }));
        map.addChild(new YMapDefaultFeaturesLayer({ zIndex: 1800 }));
        listener = new YMapListener({
          layer: 'any',
          onClick: (_object, event) => {
            if (pickMode && event?.coordinates) {
              onPick({ lat: Number(event.coordinates[1].toFixed(6)), lng: Number(event.coordinates[0].toFixed(6)) });
            }
          }
        });
        map.addChild(listener);
        visible.forEach(place => {
          const myVisits = visits.filter(v => v.restaurant_id === place.id);
          const personCount = new Set(myVisits.map(v => v.user_id)).size;
          const status = personCount >= Math.min(members.length || 2, 2) && personCount > 1 ? 'both' : personCount ? 'visited' : 'empty';
          const el = document.createElement('button');
          el.type = 'button';
          el.className = `ymaps-our-marker ${status} ${selectedId === place.id ? 'active' : ''}`;
          el.title = place.name;
          el.textContent = '✦';
          el.addEventListener('click', event => { event.stopPropagation(); onSelect(place.id); });
          const marker = new YMapMarker({ coordinates: [Number(place.lng), Number(place.lat)] }, el);
          map.addChild(marker);
          markers.push(marker);
        });
        mapRef.current = map;
      } catch (err) {
        if (!cancelled) setError(err?.message || 'Не удалось загрузить карту Яндекса');
      }
    })();
    return () => {
      cancelled = true;
      try {
        markers.forEach(marker => map?.removeChild(marker));
        if (listener) map?.removeChild(listener);
        map?.destroy?.();
      } catch { /* Yandex API may already be disposed */ }
      mapRef.current = null;
    };
    // Map is recreated on data changes so marker state remains in sync.
  }, [restaurants, visits, members, selectedId, pickMode, onPick, onSelect, visible, selectedPlace]);

  return <div className="map-host" ref={hostRef}>
    {error && <div className="map-error">Яндекс Карты не загрузились. Переключись на OpenStreetMap.</div>}
  </div>;
}

export default function MapView({ restaurants, visits, members, selectedId, onSelect, pickMode, onPick }) {
  const [provider, setProvider] = useState(YANDEX_API_KEY ? 'yandex' : 'osm');
  const center = [60, 100];
  const hasYandex = Boolean(YANDEX_API_KEY);

  const selectedPlace = restaurants.find(item => item.id === selectedId);

  return <div className={pickMode ? 'map-shell pick-mode' : 'map-shell'}>
    <div className="map-provider-toggle">
      {hasYandex && <button className={provider === 'yandex' ? 'active' : ''} onClick={() => setProvider('yandex')}>Яндекс</button>}
      <button className={provider === 'osm' ? 'active' : ''} onClick={() => setProvider('osm')}>OSM</button>
    </div>
    {provider === 'yandex' && hasYandex ? (
      <YandexMap key="yandex-map" {...{ restaurants, visits, members, selectedId, onSelect, pickMode, onPick }} />
    ) : (
      <MapContainer key="osm-map" center={center} zoom={3} minZoom={2} maxZoom={18} scrollWheelZoom preferCanvas>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <MapClick pickMode={pickMode} onPick={onPick} />
        <ChangeView place={selectedPlace} />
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
      </MapContainer>
    )}
    {pickMode && <div className="map-pick-hint"><MousePointer2 size={15} /> Нажми на карту, чтобы поставить точку</div>}
    <div className="map-legend">
      <span><i className="legend-dot visited" /> Отмечено</span>
      <span><i className="legend-dot both" /> Были оба</span>
      <span><i className="legend-dot empty" /> Ещё нет</span>
    </div>
    <div className="map-brand"><MapPin size={13} /> НАШИ МАКИ</div>
  </div>;
}
