import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AttributionControl, Map as MapLibreMap, Marker as MapLibreMarker, Popup as MapLibrePopup, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { MapPin, Search, Store, LoaderCircle, MapPinned, Plus, Maximize2, Minimize2, Compass } from 'lucide-react';
import 'maplibre-gl/dist/maplibre-gl.css';

setWorkerUrl(workerUrl);

const DARK_MAP_STYLE = 'https://tiles.openfreemap.org/styles/dark';
const OSM_CANDIDATE_SOURCE = 'mzs-osm-candidates';
const OSM_CANDIDATE_GLOW_LAYER = 'mzs-osm-candidate-glow';
const OSM_CANDIDATE_CORE_LAYER = 'mzs-osm-candidate-core';
const PLACE_CLUSTER_SOURCE = 'mzs-place-clusters';
const PLACE_CLUSTER_LAYER = 'mzs-place-cluster-circles';
const PLACE_CLUSTER_COUNT_LAYER = 'mzs-place-cluster-count';
const PLACE_UNCLUSTERED_LAYER = 'mzs-place-unclustered';

function candidateKeyFor(place) {
  return `${place.osm_type || 'node'}:${place.osm_id ?? `${place.lat},${place.lng}`}`;
}

function displayCandidateName(name) {
  return !name || /вкусно\s*(?:[—–-]\s*)?и\s*точка/i.test(name) ? 'Мака' : name;
}

function addressDetailScore(value) {
  const address = String(value || '').trim();
  if (!address) return 0;
  const hasHouse = /(?:^|[,\s])(?:д\.?\s*)?\d+[а-яa-z]?(?:[-/]\d+[а-яa-z]?)?(?:\s*(?:к\.?|корп\.?|стр\.?|лит\.?)\s*\d+)?\s*$/i.test(address);
  const hasStreet = /(?:улица|ул\.?|проспект|пр-т|переулок|пер\.?|шоссе|набережная|бульвар|street|road|avenue|lane)/i.test(address);
  return (hasStreet ? 2 : 1) + (hasHouse ? 4 : 0) + Math.min(address.length / 80, 1);
}

function preferDetailedAddress(current, next) {
  return addressDetailScore(next) > addressDetailScore(current) ? String(next || '') : String(current || next || '');
}

function statusForPlace(place, visits, currentUserId) {
  const placeVisits = visits.filter(visit => visit.restaurant_id === place.id);
  const mine = placeVisits.some(visit => visit.user_id === currentUserId);
  const friend = placeVisits.some(visit => visit.user_id !== currentUserId);
  return mine && friend ? 'both' : mine ? 'mine' : friend ? 'friend' : 'empty';
}

function markerFace(member, role) {
  const face = document.createElement('span');
  face.className = 'mzs-marker-face ' + role;
  if (member?.color_hex) face.style.backgroundColor = member.color_hex;
  if (member?.avatar_url) {
    const image = document.createElement('img');
    image.src = member.avatar_url;
    image.alt = '';
    image.draggable = false;
    face.appendChild(image);
  } else {
    face.textContent = (member?.display_name || (role === 'mine' ? 'Я' : 'Д')).slice(0, 1).toUpperCase();
  }
  return face;
}

function ratingAverageForPlace(place, ratings) {
  const values = ratings.filter(rating => rating.restaurant_id === place.id)
    .map(rating => [rating.room, rating.location, rating.food, rating.vibe].map(Number)
      .filter(value => Number.isFinite(value) && value >= 1 && value <= 5))
    .map(scores => scores.length ? scores.reduce((sum, value) => sum + value, 0) / scores.length : null)
    .filter(value => value !== null);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function makePlaceMarker(place, status, active, onSelect, members, visits, ratings, currentUserId, map) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'mzs-map-marker ' + status + (active ? ' active' : '');
  element.setAttribute('aria-label', place.custom_name || 'Мак');
  element.title = place.custom_name || 'Мак';

  const content = document.createElement('span');
  content.className = 'mzs-map-marker-content';

  if (status === 'mine' || status === 'friend') {
    const member = status === 'mine'
      ? members.find(item => item.user_id === currentUserId)
      : members.find(item => item.user_id !== currentUserId && visits.some(visit => visit.restaurant_id === place.id && visit.user_id === item.user_id));
    if (member?.color_hex) element.style.borderColor = member.color_hex;
    content.appendChild(markerFace(member, status));
  } else if (status === 'both') {
    const pair = document.createElement('span');
    pair.className = 'mzs-marker-pair';
    pair.appendChild(markerFace(members.find(item => item.user_id === currentUserId), 'mine'));
    pair.appendChild(markerFace(members.find(item => item.user_id !== currentUserId), 'friend'));
    content.appendChild(pair);
  } else {
    content.textContent = '•';
  }

  const rating = ratingAverageForPlace(place, ratings);
  if (rating !== null) {
    const ratingBadge = document.createElement('span');
    ratingBadge.className = 'mzs-map-marker-rating';
    ratingBadge.textContent = rating.toFixed(1);
    ratingBadge.title = `Средняя оценка: ${rating.toFixed(1)} из 5`;
    content.appendChild(ratingBadge);
    element.setAttribute('aria-label', `${place.custom_name || 'Мак'}, оценка ${rating.toFixed(1)}`);
  }
  element.appendChild(content);
  element.addEventListener('click', event => {
    event.stopPropagation();
    onSelect(place.id);
  });
  const lngLat = [Number(place.lng), Number(place.lat)];
  if (window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) {
    const preview = document.createElement('div');
    preview.className = 'mzs-place-preview-content';
    const eyebrow = document.createElement('span');
    eyebrow.className = 'mzs-place-preview-eyebrow';
    eyebrow.textContent = status === 'both' ? 'БЫЛИ ВМЕСТЕ' : status === 'mine' ? 'ТВОЙ МАК' : status === 'friend' ? 'МАК ДРУГА' : 'НА КАРТЕ';
    const title = document.createElement('b');
    title.textContent = place.custom_name || place.name || 'Мак';
    preview.append(eyebrow, title);
    const location = [place.address, place.city, place.region].filter(Boolean).join(' · ');
    if (location) {
      const address = document.createElement('small');
      address.textContent = location;
      preview.appendChild(address);
    }
    const rating = ratingAverageForPlace(place, ratings);
    if (rating !== null) {
      const score = document.createElement('span');
      score.className = 'mzs-place-preview-rating';
      score.textContent = '★ ' + rating.toFixed(1) + ' / 5';
      preview.appendChild(score);
    }
    const popup = new MapLibrePopup({ closeButton: false, closeOnClick: false, offset: 16, className: 'mzs-place-preview' })
      .setLngLat(lngLat).setDOMContent(preview);
    element.addEventListener('mouseenter', () => popup.addTo(map));
    element.addEventListener('mouseleave', () => popup.remove());
    element.addEventListener('focus', () => popup.addTo(map));
    element.addEventListener('blur', () => popup.remove());
  }
  return new MapLibreMarker({ element, anchor: 'center' }).setLngLat(lngLat);
}

function makeCurrentLocationMarker(location) {
  const element = document.createElement('div');
  element.className = 'mzs-user-location-marker';
  element.setAttribute('role', 'img');
  element.setAttribute('aria-label', 'Твоё местоположение');
  element.title = 'Ты здесь';

  const pulse = document.createElement('span');
  pulse.className = 'mzs-user-location-pulse';
  const dot = document.createElement('span');
  dot.className = 'mzs-user-location-dot';
  element.append(pulse, dot);

  return new MapLibreMarker({ element, anchor: 'center' })
    .setLngLat([Number(location.lng), Number(location.lat)]);
}

export default function MapView({
  restaurants, visibleRestaurants, visits, ratings, members, currentUserId,
  selectedId, onSelect, pickMode, onPick, onAddPlace
}) {
  const containerRef = useRef(null);
  const shellRef = useRef(null);
  const mapRef = useRef(null);
  const placeMarkersRef = useRef([]);
  const candidateByKeyRef = useRef(new Map());
  const onCandidateSelectRef = useRef(null);
  const userLocationMarkerRef = useRef(null);
  const pickModeRef = useRef(pickMode);
  const onPickRef = useRef(onPick);
  const onSelectRef = useRef(onSelect);
  const mapReadyRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState('');
  const [bounds, setBounds] = useState(null);
  const [zoom, setZoom] = useState(4);
  const [osmCandidates, setOsmCandidates] = useState([]);
  const [selectedCandidateKey, setSelectedCandidateKey] = useState(null);
  const [osmLoading, setOsmLoading] = useState(false);
  const [reverseLoading, setReverseLoading] = useState(false);
  const [locatingMe, setLocatingMe] = useState(false);
  const [currentLocation, setCurrentLocation] = useState(null);
  const [searchMessage, setSearchMessage] = useState('');
  const [flyCenter, setFlyCenter] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement && shellRef.current?.contains(document.fullscreenElement)));
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const node = shellRef.current;
    if (!node) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (node.requestFullscreen) await node.requestFullscreen();
    } catch { /* Fullscreen may be denied by browser policy. */ }
  }, []);

  useEffect(() => {
    pickModeRef.current = pickMode;
    onPickRef.current = onPick;
    onSelectRef.current = onSelect;
  }, [pickMode, onPick, onSelect]);

  useEffect(() => {
    if (!containerRef.current) return undefined;
    const map = new MapLibreMap({
      container: containerRef.current,
      style: DARK_MAP_STYLE,
      center: [50, 58],
      zoom: 4,
      minZoom: 2,
      maxZoom: 19,
      attributionControl: false,
      renderWorldCopies: false,
      maxPitch: 0,
      pitch: 0
    });
    mapRef.current = map;
    map.addControl(new AttributionControl({ compact: false }), 'top-right');
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();

    const reportBounds = () => {
      const currentBounds = map.getBounds();
      setBounds({
        south: currentBounds.getSouth(),
        west: currentBounds.getWest(),
        north: currentBounds.getNorth(),
        east: currentBounds.getEast()
      });
      setZoom(map.getZoom());
    };
    const markMapReady = () => {
      mapReadyRef.current = true;
      setMapError('');
      setMapReady(true);
      reportBounds();
      map.resize();
    };
    const onLoad = () => markMapReady();
    const onStyleLoad = () => markMapReady();
    const onError = event => {
      // Ignore tile/glyph hiccups once the style is already usable. A successful
      // style.load/load event always clears a previous recoverable error.
      if (!mapReadyRef.current && !map.isStyleLoaded() && event?.error) {
        setMapError('Не удалось загрузить тёмную карту. Проверь интернет и попробуй ещё раз.');
      }
    };

    map.on('load', onLoad);
    map.on('style.load', onStyleLoad);
    map.on('moveend', reportBounds);
    map.on('zoomend', reportBounds);
    map.on('error', onError);

    const resizeMap = () => {
      window.requestAnimationFrame(() => {
        if (!mapRef.current) return;
        map.resize();
        if (map.isStyleLoaded()) reportBounds();
      });
    };
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(resizeMap)
      : null;
    if (resizeObserver && containerRef.current) resizeObserver.observe(containerRef.current);
    window.addEventListener('resize', resizeMap, { passive: true });
    window.visualViewport?.addEventListener('resize', resizeMap, { passive: true });

    return () => {
      map.off('load', onLoad);
      map.off('style.load', onStyleLoad);
      map.off('moveend', reportBounds);
      map.off('zoomend', reportBounds);
      map.off('error', onError);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', resizeMap);
      window.visualViewport?.removeEventListener('resize', resizeMap);
      placeMarkersRef.current.forEach(marker => marker.remove());
      userLocationMarkerRef.current?.remove();
      userLocationMarkerRef.current = null;
      placeMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
      mapReadyRef.current = false;
      setMapReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;
    const handleClick = event => {
      if (!pickModeRef.current) return;

      const candidateLayers = map.getLayer(OSM_CANDIDATE_CORE_LAYER)
        ? [OSM_CANDIDATE_CORE_LAYER] : [];
      const candidateFeature = candidateLayers.length
        ? map.queryRenderedFeatures(event.point, { layers: candidateLayers })[0]
        : null;
      const candidateKey = candidateFeature?.properties?.candidateKey;
      const candidate = candidateKey != null
        ? candidateByKeyRef.current.get(String(candidateKey))
        : null;

      if (candidate) {
        onCandidateSelectRef.current?.(candidate);
        return;
      }

      onPickRef.current({
        lat: Number(event.lngLat.lat.toFixed(6)),
        lng: Number(event.lngLat.lng.toFixed(6))
      });
    };
    map.on('click', handleClick);
    return () => map.off('click', handleClick);
  }, [mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !currentLocation) return undefined;

    const marker = makeCurrentLocationMarker(currentLocation);
    marker.addTo(map);
    userLocationMarkerRef.current = marker;

    return () => {
      marker.remove();
      if (userLocationMarkerRef.current === marker) userLocationMarkerRef.current = null;
    };
  }, [mapReady, currentLocation]);

  const selectedPlace = restaurants.find(item => item.id === selectedId);

  const retryMap = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    mapReadyRef.current = false;
    setMapError('');
    setMapReady(false);
    try {
      map.setStyle(DARK_MAP_STYLE, { diff: false });
    } catch {
      setMapError('Не удалось перезапустить карту. Обнови страницу и попробуй ещё раз.');
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || selectedPlace?.lat == null || selectedPlace?.lng == null) return;
    map.flyTo({
      center: [Number(selectedPlace.lng), Number(selectedPlace.lat)],
      zoom: Math.max(map.getZoom(), 13),
      duration: 650
    });
  }, [mapReady, selectedPlace?.id, selectedPlace?.lat, selectedPlace?.lng]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !flyCenter) return;
    map.flyTo({ center: [Number(flyCenter[1]), Number(flyCenter[0])], zoom: 14, duration: 800 });
  }, [mapReady, flyCenter]);

  useEffect(() => {
    if (pickMode) {
      setSelectedCandidateKey(null);
      setSearchMessage('Приблизь карту к району и нажми «Найти маки здесь» или выбери точку вручную.');
    } else {
      setOsmCandidates([]);
      setSelectedCandidateKey(null);
      setSearchMessage('');
    }
  }, [pickMode]);

  const existingKeys = useMemo(() => new Set(restaurants.map(place =>
    place.source && place.source_id ? `${place.source}:${place.source_id}` : ''
  )), [restaurants]);

  const completePick = useCallback(async place => {
    const selected = { ...place };
    if (selected.lat == null || selected.lng == null) return;
    setReverseLoading(true);
    setSearchMessage('Определяем адрес…');
    try {
      const params = new URLSearchParams({ lat: String(selected.lat), lon: String(selected.lng), v: '2' });
      const response = await fetch(`/api/reverse?${params.toString()}`);
      if (response.ok) {
        const payload = await response.json();
        // Reverse geocoding is authoritative for administrative areas; keep
        // the exact street/house from the selected OSM restaurant when present.
        selected.address = preferDetailedAddress(selected.address, payload.address);
        selected.city = payload.city || selected.city || '';
        selected.region = payload.region || selected.region || '';
        selected.osm_type = selected.osm_type || payload.osm_type || '';
        selected.osm_id = selected.osm_id || payload.osm_id || '';
      }
    } catch {
      // Coordinates are enough to save the selected place if reverse geocoding is unavailable.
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
      setSelectedCandidateKey(null);
      setSearchMessage(places.length
        ? `Найдено точек: ${places.length}. Нажми на строку, чтобы посмотреть точку; повторное нажатие или плюс добавит её.`
        : 'В этой области OSM пока не содержит отмеченных ресторанов сети. Можно поставить точку вручную.');
    } catch (error) {
      setSearchMessage(error.message || 'Не удалось связаться с OpenStreetMap.');
    } finally {
      setOsmLoading(false);
    }
  }, [bounds, zoom]);

  const addOsmPlace = useCallback(place => {
    setSelectedCandidateKey(candidateKeyFor(place));
    completePick({
      ...place,
      source: 'osm',
      source_id: `${place.osm_type || 'node'}:${place.osm_id}`
    });
  }, [completePick]);

  const focusOsmPlace = useCallback(place => {
    const key = candidateKeyFor(place);
    if (selectedCandidateKey === key) {
      addOsmPlace(place);
      return;
    }
    setSelectedCandidateKey(key);
    const map = mapRef.current;
    if (map) {
      map.flyTo({
        center: [Number(place.lng), Number(place.lat)],
        zoom: Math.max(map.getZoom(), 16),
        duration: 650
      });
    }
    setSearchMessage(`${displayCandidateName(place.name)} выбрана. Нажми на строку ещё раз или на плюс, чтобы добавить.`);
  }, [selectedCandidateKey, addOsmPlace]);

  const locateMe = useCallback(() => {
    if (!navigator.geolocation) {
      setSearchMessage('Этот браузер не поддерживает определение местоположения.');
      return;
    }
    if (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
      setSearchMessage('Для геолокации открой сайт по защищённому адресу HTTPS.');
      return;
    }

    setLocatingMe(true);
    setSearchMessage('Запрашиваем точное местоположение…');

    const searchAroundPosition = async position => {
      const latitude = Number(position.coords.latitude.toFixed(6));
      const longitude = Number(position.coords.longitude.toFixed(6));
      const accuracy = Math.round(position.coords.accuracy || 0);
      setCurrentLocation({ lat: latitude, lng: longitude, accuracy });

      const map = mapRef.current;
      if (map) {
        map.flyTo({
          center: [longitude, latitude],
          zoom: 17,
          duration: 900
        });
      }

      // Search a compact area around the GPS fix, rather than relying on
      // whichever part of the map happened to be visible before locating.
      const latitudeRadius = 0.009;
      const longitudeRadius = latitudeRadius / Math.max(Math.cos(latitude * Math.PI / 180), 0.2);
      const nearbyBounds = {
        south: Math.max(-89.999, latitude - latitudeRadius),
        west: Math.max(-179.999, longitude - longitudeRadius),
        north: Math.min(89.999, latitude + latitudeRadius),
        east: Math.min(179.999, longitude + longitudeRadius)
      };

      setOsmLoading(true);
      setOsmCandidates([]);
      setSelectedCandidateKey(null);
      setSearchMessage('Нашёл твоё местоположение. Ищем маки рядом…');

      try {
        const params = new URLSearchParams({
          south: nearbyBounds.south.toFixed(5),
          west: nearbyBounds.west.toFixed(5),
          north: nearbyBounds.north.toFixed(5),
          east: nearbyBounds.east.toFixed(5)
        });
        const response = await fetch(`/api/places?${params.toString()}`);
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Поиск рядом временно недоступен');

        const places = Array.isArray(payload.places) ? payload.places : [];
        setOsmCandidates(places);
        setSelectedCandidateKey(null);
        const accuracyHint = accuracy > 1200
          ? ` Координаты приблизительные (погрешность около ${accuracy.toLocaleString('ru-RU')} м).`
          : '';
        setSearchMessage(places.length
          ? `Рядом найдено точек: ${places.length}. Выбери нужный мак из списка или на карте.${accuracyHint}`
          : `В ближайшем районе не нашлось отмеченных в OpenStreetMap ресторанов сети. Можно приблизить карту и расширить поиск.${accuracyHint}`);
      } catch (error) {
        setSearchMessage(error.message || 'Не удалось найти маки рядом. Попробуй поиск по карте.');
      } finally {
        setOsmLoading(false);
        setLocatingMe(false);
      }
    };

    const handleFinalError = error => {
      setLocatingMe(false);
      if (error?.code === 1) {
        setSearchMessage('Доступ к геолокации запрещён. Разреши сайту использовать местоположение в настройках браузера и попробуй снова.');
      } else if (error?.code === 3) {
        setSearchMessage('GPS не ответил вовремя. Попробуй ещё раз или включи точную геолокацию на устройстве.');
      } else {
        setSearchMessage('Не получилось определить координаты. Проверь, включена ли геолокация на устройстве.');
      }
    };

    const tryApproximateFix = error => {
      // If GPS is unavailable or slow, make one fallback attempt using the
      // network-based location provider. Permission denials are not retried.
      if (error?.code === 2 || error?.code === 3) {
        setSearchMessage('GPS пока не отвечает. Пробуем определить местоположение по сети…');
        navigator.geolocation.getCurrentPosition(
          searchAroundPosition,
          handleFinalError,
          { enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 }
        );
      } else {
        handleFinalError(error);
      }
    };

    navigator.geolocation.getCurrentPosition(
      searchAroundPosition,
      tryApproximateFix,
      { enableHighAccuracy: true, timeout: 18000, maximumAge: 0 }
    );
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;
    const places = (visibleRestaurants || restaurants).filter(place =>
      Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lng))
    );
    const features = places.map(place => {
      const status = statusForPlace(place, visits, currentUserId);
      return {
        type: 'Feature',
        properties: {
          placeId: place.id,
          status,
          mineCount: status === 'mine' ? 1 : 0,
          friendCount: status === 'friend' ? 1 : 0,
          bothCount: status === 'both' ? 1 : 0,
          emptyCount: status === 'empty' ? 1 : 0
        },
        geometry: { type: 'Point', coordinates: [Number(place.lng), Number(place.lat)] }
      };
    });
    const data = { type: 'FeatureCollection', features };
    let disposed = false;

    const ensureLayers = () => {
      if (disposed || !map.isStyleLoaded()) return;
      try {
        if (!map.getSource(PLACE_CLUSTER_SOURCE)) {
          map.addSource(PLACE_CLUSTER_SOURCE, {
            type: 'geojson',
            data,
            cluster: true,
            clusterRadius: 48,
            clusterMaxZoom: 12,
            clusterProperties: {
              mineCount: ['+', ['get', 'mineCount']],
              friendCount: ['+', ['get', 'friendCount']],
              bothCount: ['+', ['get', 'bothCount']],
              emptyCount: ['+', ['get', 'emptyCount']]
            }
          });
        }
        if (!map.getLayer(PLACE_CLUSTER_LAYER)) {
          map.addLayer({
            id: PLACE_CLUSTER_LAYER,
            type: 'circle',
            source: PLACE_CLUSTER_SOURCE,
            filter: ['has', 'point_count'],
            paint: {
              'circle-color': [
                'case',
                ['>=', ['get', 'bothCount'], ['*', ['get', 'point_count'], 0.5]], '#B58F99',
                ['>=', ['get', 'mineCount'], ['get', 'friendCount']], '#E66E61',
                ['>', ['get', 'friendCount'], 0], '#7894D0',
                '#8792A3'
              ],
              'circle-radius': ['step', ['get', 'point_count'], 18, 5, 21, 12, 25, 30, 29],
              'circle-stroke-width': 2,
              'circle-stroke-color': 'rgba(255,255,255,.92)',
              'circle-opacity': 0.96,
              'circle-blur': 0.04
            }
          });
        }
        if (!map.getLayer(PLACE_CLUSTER_COUNT_LAYER)) {
          map.addLayer({
            id: PLACE_CLUSTER_COUNT_LAYER,
            type: 'symbol',
            source: PLACE_CLUSTER_SOURCE,
            filter: ['has', 'point_count'],
            layout: {
              'text-field': ['get', 'point_count_abbreviated'],
              'text-font': ['Open Sans Bold'],
              'text-size': 12,
              'text-allow-overlap': true
            },
            paint: {
              'text-color': '#fff',
              'text-halo-color': 'rgba(20,23,32,.24)',
              'text-halo-width': 1
            }
          });
        }
        if (!map.getLayer(PLACE_UNCLUSTERED_LAYER)) {
          map.addLayer({
            id: PLACE_UNCLUSTERED_LAYER,
            type: 'circle',
            source: PLACE_CLUSTER_SOURCE,
            filter: ['!', ['has', 'point_count']],
            paint: {
              'circle-color': [
                'match', ['get', 'status'],
                'mine', '#E66E61',
                'friend', '#7894D0',
                'both', '#B58F99',
                '#8792A3'
              ],
              'circle-radius': 6,
              'circle-stroke-width': 1.7,
              'circle-stroke-color': '#fff'
            }
          });
        }
        const source = map.getSource(PLACE_CLUSTER_SOURCE);
        source?.setData(data);
        [PLACE_CLUSTER_LAYER, PLACE_CLUSTER_COUNT_LAYER].forEach(layer => {
          if (map.getLayer(layer)) map.setLayoutProperty(layer, 'visibility', pickMode ? 'none' : 'visible');
        });
        if (map.getLayer(PLACE_UNCLUSTERED_LAYER)) {
          map.setLayoutProperty(PLACE_UNCLUSTERED_LAYER, 'visibility', pickMode || zoom > 12.25 ? 'none' : 'visible');
        }
      } catch {
        // Wait for MapLibre to finish applying its style.
      }
    };

    const onClusterClick = event => {
      const feature = map.queryRenderedFeatures(event.point, { layers: [PLACE_CLUSTER_LAYER] })[0];
      const clusterId = feature?.properties?.cluster_id;
      const center = feature?.geometry?.coordinates;
      const source = map.getSource(PLACE_CLUSTER_SOURCE);
      if (clusterId == null || !center || !source?.getClusterExpansionZoom) return;
      source.getClusterExpansionZoom(Number(clusterId)).then(expansionZoom => {
        if (!disposed) map.easeTo({ center, zoom: expansionZoom, duration: 520 });
      }).catch(() => {});
    };
    const onEnter = () => { map.getCanvas().style.cursor = 'pointer'; };
    const onLeave = () => { map.getCanvas().style.cursor = pickModeRef.current ? 'crosshair' : ''; };

    map.on('style.load', ensureLayers);
    map.on('click', PLACE_CLUSTER_LAYER, onClusterClick);
    map.on('mouseenter', PLACE_CLUSTER_LAYER, onEnter);
    map.on('mouseleave', PLACE_CLUSTER_LAYER, onLeave);
    ensureLayers();

    return () => {
      disposed = true;
      map.off('style.load', ensureLayers);
      map.off('click', PLACE_CLUSTER_LAYER, onClusterClick);
      map.off('mouseenter', PLACE_CLUSTER_LAYER, onEnter);
      map.off('mouseleave', PLACE_CLUSTER_LAYER, onLeave);
    };
  }, [mapReady, restaurants, visibleRestaurants, visits, currentUserId, pickMode, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;
    placeMarkersRef.current.forEach(marker => marker.remove());
    placeMarkersRef.current = [];

    if (zoom <= 12.25) return undefined;
    const visible = (visibleRestaurants || restaurants).filter(place =>
      place.lat != null && place.lng != null
    );
    visible.forEach(place => {
      const status = statusForPlace(place, visits, currentUserId);
      const marker = makePlaceMarker(place, status, selectedId === place.id,
        id => onSelectRef.current(id), members, visits, ratings || [], currentUserId, map);
      marker.addTo(map);
      placeMarkersRef.current.push(marker);
    });
    return undefined;
  }, [mapReady, restaurants, visibleRestaurants, visits, ratings, members, currentUserId, selectedId, zoom]);

  useEffect(() => {
    onCandidateSelectRef.current = focusOsmPlace;
  }, [focusOsmPlace]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;

    const byKey = new Map();
    const features = pickMode ? osmCandidates
      .filter(place => Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lng)))
      .map(place => {
        const key = candidateKeyFor(place);
        byKey.set(key, place);
        return {
          type: 'Feature',
          properties: { candidateKey: key },
          geometry: { type: 'Point', coordinates: [Number(place.lng), Number(place.lat)] }
        };
      }) : [];
    candidateByKeyRef.current = byKey;
    const featureCollection = { type: 'FeatureCollection', features };

    let disposed = false;
    const onEnter = () => { map.getCanvas().style.cursor = 'pointer'; };
    const onLeave = () => { map.getCanvas().style.cursor = pickModeRef.current ? 'crosshair' : ''; };
    const syncCandidateLayer = () => {
      if (disposed || !map.isStyleLoaded()) return;
      try {
        if (!map.getSource(OSM_CANDIDATE_SOURCE)) {
          map.addSource(OSM_CANDIDATE_SOURCE, {
            type: 'geojson',
            data: featureCollection
          });
        }
        if (!map.getLayer(OSM_CANDIDATE_GLOW_LAYER)) {
          map.addLayer({
            id: OSM_CANDIDATE_GLOW_LAYER,
            type: 'circle',
            source: OSM_CANDIDATE_SOURCE,
            paint: {
              'circle-color': '#ff5964',
              'circle-radius': 12,
              'circle-blur': 0.35,
              'circle-opacity': 0.42
            }
          });
        }
        if (!map.getLayer(OSM_CANDIDATE_CORE_LAYER)) {
          map.addLayer({
            id: OSM_CANDIDATE_CORE_LAYER,
            type: 'circle',
            source: OSM_CANDIDATE_SOURCE,
            paint: {
              'circle-color': '#ff5964',
              'circle-radius': 5,
              'circle-stroke-color': '#fff4f2',
              'circle-stroke-width': 1.5,
              'circle-opacity': 1
            }
          });
        }
        map.getSource(OSM_CANDIDATE_SOURCE)?.setData(featureCollection);
        map.off('mouseenter', OSM_CANDIDATE_CORE_LAYER, onEnter);
        map.off('mouseleave', OSM_CANDIDATE_CORE_LAYER, onLeave);
        map.on('mouseenter', OSM_CANDIDATE_CORE_LAYER, onEnter);
        map.on('mouseleave', OSM_CANDIDATE_CORE_LAYER, onLeave);
        map.off('idle', syncCandidateLayer);
      } catch {
        // Wait until MapLibre finishes applying its current style.
      }
    };

    map.on('style.load', syncCandidateLayer);
    map.on('idle', syncCandidateLayer);
    syncCandidateLayer();

    return () => {
      disposed = true;
      map.off('style.load', syncCandidateLayer);
      map.off('idle', syncCandidateLayer);
      map.off('mouseenter', OSM_CANDIDATE_CORE_LAYER, onEnter);
      map.off('mouseleave', OSM_CANDIDATE_CORE_LAYER, onLeave);
    };
  }, [mapReady, pickMode, osmCandidates]);

  return <div className={pickMode ? 'map-shell pick-mode' : 'map-shell'} ref={shellRef}>
    <div className="maplibre-host" ref={containerRef} />
    <button type="button" className="map-fullscreen-button" onClick={toggleFullscreen}
      title={isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран'} aria-label={isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран'}>
      {isFullscreen ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}
    </button>
    {!mapReady && !mapError && <div className="map-loading"><LoaderCircle className="spin" size={18} /><span>Загружаем тёмную карту…</span></div>}
    {mapError && <div className="map-load-error">
      <MapPin size={16}/><span>{mapError}</span>
      <button type="button" onClick={retryMap}>Повторить</button>
    </div>}

    {!pickMode && mapReady && restaurants.length === 0 && <div className="map-empty-state">
      <div className="map-empty-art"><span/><span/><span/><Compass size={28}/><i/></div>
      <div className="map-empty-copy"><small>ТВОЯ ИСТОРИЯ НАЧИНАЕТСЯ ЗДЕСЬ</small><b>Карта пока чистая</b>
        <p>Добавь первое место, чтобы начать собирать свою карту поездок и впечатлений.</p></div>
      <button type="button" className="button primary" onClick={onAddPlace}><Plus size={16}/> Добавить первый мак</button>
    </div>}

    {pickMode && <div className="map-picker-panel">
      <div className="map-picker-heading">
        <div><b>Добавить мак</b><small>Найди точку в OpenStreetMap или выбери её вручную</small></div>
        <span className="map-picker-count">{osmCandidates.length || ''}</span>
      </div>
      <div className="map-picker-results">
        {osmLoading && <div className="map-picker-empty"><LoaderCircle className="spin" size={18} /> Ищем рестораны…</div>}
        {!osmLoading && osmCandidates.length === 0 && <div className="map-picker-empty">Приблизь карту до нужного района и нажми «Найти маки здесь».</div>}
        {!osmLoading && osmCandidates.slice(0, 50).map(place => {
          const osmId = candidateKeyFor(place);
          const alreadyAdded = existingKeys.has(`osm:${osmId}`);
          const selected = selectedCandidateKey === osmId;
          return <div key={osmId} className={`map-picker-result-row ${selected ? 'selected' : ''} ${alreadyAdded ? 'already-added' : ''}`}>
            <button type="button" className="map-picker-result" onClick={() => !alreadyAdded && focusOsmPlace(place)} disabled={alreadyAdded}>
              <span className="map-picker-result-icon"><Store size={15} /></span>
              <span className="map-picker-result-copy">
                <b>{displayCandidateName(place.name)}</b>
                <small>{[place.address, place.city, place.region].filter(Boolean).join(' · ') || 'Адрес уточняется по карте'}</small>
              </span>
              {alreadyAdded && <span className="map-picker-result-status">Уже есть</span>}
            </button>
            {selected && !alreadyAdded && <button type="button" className="map-picker-result-add"
              title="Добавить выбранный мак" aria-label={`Добавить ${displayCandidateName(place.name)}`}
              onClick={() => addOsmPlace(place)}><Plus size={16} /></button>}
          </div>;
        })}
        {!osmLoading && osmCandidates.length > 50 && <div className="map-picker-empty">Показаны первые 50 результатов. Уточни район карты.</div>}
      </div>
      {searchMessage && <div className="map-picker-message">{searchMessage}</div>}
      <div className="map-picker-bottom">
        <button className="map-picker-secondary" onClick={locateMe} type="button" disabled={locatingMe || osmLoading}>
          {locatingMe ? <LoaderCircle size={14} className="spin" /> : <MapPinned size={14} />}
          {locatingMe ? 'Ищу рядом…' : 'Моё местоположение'}
        </button>
        <button className="map-picker-secondary" onClick={findOsmRestaurants} type="button" disabled={osmLoading || zoom < 11}>
          {osmLoading ? <LoaderCircle size={14} className="spin" /> : <Search size={14} />}
          Найти маки здесь
        </button>
      </div>
      {reverseLoading && <div className="map-picker-message"><LoaderCircle className="spin" size={14} /> Определяем адрес выбранной точки…</div>}
      <a className="map-picker-official-link" href="https://vkusnoitochka.ru/restaurants" target="_blank" rel="noreferrer">Список ресторанов сети ↗</a>
    </div>}

  </div>;
}
