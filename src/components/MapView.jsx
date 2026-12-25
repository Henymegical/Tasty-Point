import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AttributionControl, Map as MapLibreMap, Marker as MapLibreMarker, Popup as MapLibrePopup, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { ArrowLeft, MapPin, Search, Store, LoaderCircle, MapPinned, Plus, Compass, Flame, Shuffle, History, X, CloudOff, CloudUpload } from 'lucide-react';
import 'maplibre-gl/dist/maplibre-gl.css';

setWorkerUrl(workerUrl);

const DARK_MAP_STYLE = 'https://tiles.openfreemap.org/styles/dark';
const OSM_CANDIDATE_SOURCE = 'mzs-osm-candidates';
const OSM_CANDIDATE_GLOW_LAYER = 'mzs-osm-candidate-glow';
const OSM_CANDIDATE_CORE_LAYER = 'mzs-osm-candidate-core';

function candidateKeyFor(place) {
  return `${place.osm_type || 'node'}:${place.osm_id ?? `${place.lat},${place.lng}`}`;
}

function displayCandidateName(name) {
  return !name || /вкусно\s*(?:[—–-]\s*)?и\s*точка/i.test(name) ? 'Мак' : name;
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

function statusForPlace(place, visits, currentUserId, adminMode = false) {
  const placeVisits = visits.filter(visit => visit.restaurant_id === place.id);
  if (adminMode) return placeVisits.length ? 'admin-visited' : 'planned';
  const mine = placeVisits.some(visit => visit.user_id === currentUserId);
  const friend = placeVisits.some(visit => visit.user_id !== currentUserId);
  return mine && friend ? 'both' : mine ? 'mine' : friend ? 'friend' : 'planned';
}

function makWord(count) {
  const value = Math.abs(Number(count) || 0);
  const lastTwo = value % 100;
  const last = value % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return 'маков';
  if (last === 1) return 'мак';
  if (last >= 2 && last <= 4) return 'мака';
  return 'маков';
}

function placeWord(count) {
  const value = Math.abs(Number(count) || 0);
  const lastTwo = value % 100;
  const last = value % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return 'мест';
  if (last === 1) return 'место';
  if (last >= 2 && last <= 4) return 'места';
  return 'мест';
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

function makePlaceMarker(map, place, status, active, onSelect, members, visits, ratings, favorites, currentUserId, groupColor, previewPopupRef) {
  // MapLibre controls the outer node's absolute positioning and transform.
  // Keep the visible pin as a child so app CSS cannot override MapLibre's marker root.
  const markerRoot = document.createElement('div');
  markerRoot.className = 'mzs-map-marker-root';
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'mzs-map-marker ' + status + (active ? ' active' : '');
  element.setAttribute('aria-label', place.custom_name || 'Мак');
  element.title = place.custom_name || 'Мак';
  markerRoot.appendChild(element);

  const content = document.createElement('span');
  content.className = 'mzs-map-marker-content';

  if (status === 'admin-visited') {
    const visitorCount = new Set(visits.filter(visit => visit.restaurant_id === place.id).map(visit => visit.user_id)).size;
    content.textContent = visitorCount > 99 ? '99+' : String(visitorCount);
    element.setAttribute('aria-label', (place.custom_name || place.name || 'Мак') + ', посещали пользователей: ' + visitorCount);
  } else if (status === 'mine' || status === 'friend') {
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

  const placeFavorites = (favorites || [])
    .filter(item => item.restaurant_id === place.id)
    .sort((a, b) => Number(b.user_id === currentUserId) - Number(a.user_id === currentUserId));
  if (placeFavorites.length) {
    const favoriteMembers = placeFavorites.slice(0, 2)
      .map(favorite => members.find(item => item.user_id === favorite.user_id))
      .filter(Boolean);
    const primaryFavorite = favoriteMembers[0];
    element.classList.add('has-favorite');
    element.style.setProperty('--favorite-ring-color', favoriteMembers.length > 1 ? (groupColor || '#B8A09F') : (primaryFavorite?.color_hex || '#B8A09F'));

    const favoriteLayer = document.createElement('span');
    favoriteLayer.className = 'mzs-map-favorite-hearts';
    favoriteMembers.forEach(member => {
      const heartBadge = document.createElement('span');
      heartBadge.className = 'mzs-map-favorite-heart';
      heartBadge.textContent = '♥';
      heartBadge.style.setProperty('--favorite-color', member.color_hex || '#B8A09F');
      heartBadge.title = (member.display_name || 'Участник') + ' добавил в избранное';
      favoriteLayer.appendChild(heartBadge);
    });
    markerRoot.appendChild(favoriteLayer);
    const favoriteNames = favoriteMembers.map(member => member.display_name || 'Участник').join(' и ');
    const previousLabel = element.getAttribute('aria-label') || 'Мак';
    element.setAttribute('aria-label', previousLabel + ', в избранном у ' + favoriteNames);
  }

  const lngLat = [Number(place.lng), Number(place.lat)];
  element.addEventListener('click', event => {
    event.stopPropagation();
    previewPopupRef.current?.remove();
    previewPopupRef.current = null;
    onSelect(place.id);
  });
  if (window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) {
    const preview = document.createElement('div');
    preview.className = 'mzs-place-preview-content';
    const eyebrow = document.createElement('span');
    eyebrow.className = 'mzs-place-preview-eyebrow';
    const visitorCount = new Set(visits.filter(visit => visit.restaurant_id === place.id).map(visit => visit.user_id)).size;
    eyebrow.textContent = status === 'admin-visited' ? 'ПОСЕЩАЛИ · ' + visitorCount : status === 'both' ? 'БЫЛИ ВМЕСТЕ' : status === 'mine' ? 'ТВОЙ МАК' : status === 'friend' ? 'МАК ДРУГА' : 'В СПИСКЕ · НЕ ПОСЕЩАЛИ';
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
    const closePreview = () => {
      if (previewPopupRef.current === popup) previewPopupRef.current = null;
      popup.remove();
    };
    const openPreview = () => {
      if (previewPopupRef.current && previewPopupRef.current !== popup) previewPopupRef.current.remove();
      previewPopupRef.current = popup;
      popup.addTo(map);
    };
    element.addEventListener('mouseenter', openPreview);
    element.addEventListener('mouseleave', closePreview);
    element.addEventListener('focus', openPreview);
    element.addEventListener('blur', closePreview);
  }
  return new MapLibreMarker({ element: markerRoot, anchor: 'center' }).setLngLat(lngLat);
}

function makeClusterMarker(map, places, members, visits, favorites, currentUserId, groupColor, onSelect) {
  const markerRoot = document.createElement('div');
  markerRoot.className = 'mzs-map-marker-root mzs-map-cluster-root';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mzs-map-cluster-marker';
  button.setAttribute('aria-label', 'Показать ' + places.length + ' ' + makWord(places.length));
  button.title = places.length + ' ' + makWord(places.length);
  const avatarStrip = document.createElement('span');
  avatarStrip.className = 'mzs-cluster-avatar-strip';
  const visitCounts = new Map();
  places.forEach(place => visits.filter(visit => visit.restaurant_id === place.id).forEach(visit => {
    visitCounts.set(visit.user_id, (visitCounts.get(visit.user_id) || 0) + 1);
  }));
  const topMembers = [...visitCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)
    .map(([userId]) => members.find(member => member.user_id === userId)).filter(Boolean);
  topMembers.forEach((member, index) => {
    const face = markerFace(member, index === 0 ? 'mine' : 'friend');
    face.classList.add('mzs-cluster-avatar');
    avatarStrip.appendChild(face);
  });
  const clusterPlaceIds = new Set(places.map(place => place.id));
  const clusterFavorites = (favorites || []).filter(favorite => clusterPlaceIds.has(favorite.restaurant_id));
  const favoriteMembers = [...new Set(clusterFavorites.map(favorite => favorite.user_id))]
    .sort((a, b) => Number(b === currentUserId) - Number(a === currentUserId))
    .slice(0, 2)
    .map(userId => members.find(member => member.user_id === userId))
    .filter(Boolean);

  const count = document.createElement('b');
  count.textContent = places.length > 99 ? '99+' : String(places.length);
  button.append(avatarStrip, count);
  if (favoriteMembers.length) {
    button.classList.add('has-favorite');
    button.style.setProperty('--favorite-ring-color', favoriteMembers.length > 1 ? (groupColor || '#B8A09F') : (favoriteMembers[0]?.color_hex || '#B8A09F'));
    const favoriteLayer = document.createElement('span');
    favoriteLayer.className = 'mzs-map-favorite-hearts mzs-cluster-favorite-hearts';
    favoriteMembers.forEach(member => {
      const heartBadge = document.createElement('span');
      heartBadge.className = 'mzs-map-favorite-heart';
      heartBadge.textContent = '♥';
      heartBadge.style.setProperty('--favorite-color', member.color_hex || '#B8A09F');
      heartBadge.title = (member.display_name || 'Участник') + ' добавил мак из этого кластера в избранное';
      favoriteLayer.appendChild(heartBadge);
    });
    markerRoot.appendChild(favoriteLayer);
    button.setAttribute('aria-label',
      'Показать ' + places.length + ' ' + makWord(places.length) + ', есть избранное');
  }
  button.addEventListener('click', event => {
    event.stopPropagation();
    const coordinates = places.map(place => [Number(place.lng), Number(place.lat)]);
    if (coordinates.length === 1) {
      map.easeTo({ center: coordinates[0], zoom: Math.min(map.getZoom() + 2.2, 13), duration: 480 });
      onSelect(places[0].id);
      return;
    }
    const longitudes = coordinates.map(point => point[0]);
    const latitudes = coordinates.map(point => point[1]);
    const minLng = Math.min(...longitudes), maxLng = Math.max(...longitudes);
    const minLat = Math.min(...latitudes), maxLat = Math.max(...latitudes);
    if (maxLng - minLng < 0.0005 && maxLat - minLat < 0.0005) {
      map.easeTo({ center: coordinates[0], zoom: Math.min(map.getZoom() + 2.2, 13), duration: 480 });
    } else {
      map.fitBounds([[minLng, minLat], [maxLng, maxLat]],
        { padding: 92, maxZoom: Math.min(map.getZoom() + 3.2, 13), duration: 520 });
    }
  });
  markerRoot.appendChild(button);
  const projectedCenter = places.reduce((acc, place) => {
    const point = map.project([Number(place.lng), Number(place.lat)]);
    return [acc[0] + point.x / places.length, acc[1] + point.y / places.length];
  }, [0, 0]);
  const center = map.unproject(projectedCenter);
  return new MapLibreMarker({ element: markerRoot, anchor: 'center' }).setLngLat(center);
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
  restaurants, visibleRestaurants, visits, ratings, members, favorites = [], currentUserId, collectionId,
  selectedId, onSelect,
  pickMode, onPick, onAddPlace, adminMode = false, onExitAdminMap,
  isOffline = false, pendingSyncCount = 0, offlineSyncStatus = 'online', onSyncNow,
  currentUserColor = '#B8A09F', groupColor = '#B8A09F', toolsContainer = null, activeFilter = 'all',
  onHistoryVisiblePlacesChange = null, winterThemeEnabled = false
}) {
  const containerRef = useRef(null);
  const shellRef = useRef(null);
  const snowfallCanvasRef = useRef(null);
  const mapRef = useRef(null);
  const placeMarkersRef = useRef([]);
  const previewPopupRef = useRef(null);
  const fittedCollectionRef = useRef(null);
  const candidateByKeyRef = useRef(new Map());
  const selectedCandidateKeyRef = useRef(null);
  const lastMapCandidateTapRef = useRef(null);
  const onCandidateSelectRef = useRef(null);
  const userLocationMarkerRef = useRef(null);
  const pickModeRef = useRef(pickMode);
  const onPickRef = useRef(onPick);
  const onSelectRef = useRef(onSelect);
  const preSelectionCameraRef = useRef(null);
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
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historyValue, setHistoryValue] = useState(null);
  const [randomNotice, setRandomNotice] = useState('');

  useEffect(() => {
    pickModeRef.current = pickMode;
    onPickRef.current = onPick;
    onSelectRef.current = onSelect;
  }, [pickMode, onPick, onSelect]);

  useEffect(() => {
    const closePreview = () => {
      previewPopupRef.current?.remove();
      previewPopupRef.current = null;
    };
    const dismissPreviewOnOutsidePress = event => {
      if (event.target?.closest?.('.mzs-map-marker, .mzs-place-preview')) return;
      closePreview();
    };
    document.addEventListener('pointerdown', dismissPreviewOnOutsidePress, true);
    return () => document.removeEventListener('pointerdown', dismissPreviewOnOutsidePress, true);
  }, []);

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
    map.doubleClickZoom.disable();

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

  // Each flake keeps a geographic position, so panning moves it with the map.
  // Zooming clears the old field and seeds a fresh one at the new scale.
  useEffect(() => {
    const map = mapRef.current;
    const canvas = snowfallCanvasRef.current;
    const shell = shellRef.current;
    if (!winterThemeEnabled || adminMode || !map || !mapReady || !canvas || !shell) return undefined;

    const context = canvas.getContext('2d', { alpha: true, desynchronized: true });
    if (!context) return undefined;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    const random = (min, max) => min + Math.random() * (max - min);
    let width = 0;
    let height = 0;
    let pixelRatio = 1;
    let particles = [];
    let frameId = 0;
    let lastFrameAt = 0;
    let lastTimeAt = 0;
    let zoomTransitionActive = false;
    let disposed = false;

    const createParticle = (x, y) => ({
      position: map.unproject([x, y]),
      radius: random(0.65, 1.55),
      opacity: random(0.38, 0.82),
      speed: random(17, 38),
      drift: random(-4.5, 4.5)
    });

    const seedVisibleSnow = () => {
      if (!width || !height) return;
      const count = Math.max(26, Math.min(54, Math.round(width * height / 22000)));
      particles = Array.from({ length: count }, () =>
        createParticle(random(0, width), random(0, height))
      );
      lastTimeAt = 0;
    };

    const resizeCanvas = () => {
      const previousWidth = width;
      const previousHeight = height;
      const rect = shell.getBoundingClientRect();
      width = Math.max(0, rect.width);
      height = Math.max(0, rect.height);
      pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.round(width * pixelRatio));
      canvas.height = Math.max(1, Math.round(height * pixelRatio));
      canvas.style.width = width + 'px';
      canvas.style.height = height + 'px';
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

      const viewportChanged = Math.abs(width - previousWidth) > 24
        || Math.abs(height - previousHeight) > 24;
      if (!particles.length || viewportChanged) seedVisibleSnow();
      requestDraw();
    };

    const draw = timestamp => {
      frameId = 0;
      if (disposed || !width || !height || zoomTransitionActive
        || document.visibilityState === 'hidden') return;

      // Keep the overlay in step with the map's own animation; the particle count is deliberately small.
      if (!reducedMotion && timestamp - lastFrameAt < 16) {
        frameId = window.requestAnimationFrame(draw);
        return;
      }

      const elapsed = lastTimeAt ? Math.min((timestamp - lastTimeAt) / 1000, 0.05) : 1 / 60;
      lastFrameAt = timestamp;
      lastTimeAt = timestamp;
      context.clearRect(0, 0, width, height);
      const zoomScale = Math.min(1.18, Math.max(0.9, Math.pow(2, (map.getZoom() - 10) * 0.035)));

      for (const particle of particles) {
        let point;
        try {
          point = map.project(particle.position);
        } catch {
          particle.position = map.unproject([random(0, width), -10]);
          continue;
        }
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;

        let x = point.x;
        let y = point.y;
        if (!reducedMotion) {
          x += particle.drift * elapsed;
          y += particle.speed * elapsed;

          if (y > height + 12) {
            x = random(0, width);
            y = -10;
          } else if (y < -12) {
            x = random(0, width);
            y = height + 10;
          } else if (x < -12) {
            x = width + 10;
            y = random(0, height);
          } else if (x > width + 12) {
            x = -10;
            y = random(0, height);
          }

          try {
            particle.position = map.unproject([x, y]);
          } catch {
            continue;
          }
        }

        if (x < -4 || x > width + 4 || y < -4 || y > height + 4) continue;
        context.globalAlpha = particle.opacity;
        context.fillStyle = '#eaf5ff';
        context.beginPath();
        context.arc(x, y, particle.radius * zoomScale, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
      if (!reducedMotion) frameId = window.requestAnimationFrame(draw);
    };

    function requestDraw() {
      if (disposed || frameId || zoomTransitionActive || document.visibilityState === 'hidden') return;
      frameId = window.requestAnimationFrame(draw);
    }

    const handleZoomStart = () => {
      zoomTransitionActive = true;
      if (frameId) window.cancelAnimationFrame(frameId);
      frameId = 0;
      lastTimeAt = 0;
      context.clearRect(0, 0, width, height);
    };

    const handleZoomEnd = () => {
      if (disposed) return;
      seedVisibleSnow();
      zoomTransitionActive = false;
      context.clearRect(0, 0, width, height);
      requestDraw();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (frameId) window.cancelAnimationFrame(frameId);
        frameId = 0;
        lastTimeAt = 0;
        return;
      }
      lastTimeAt = 0;
      requestDraw();
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(resizeCanvas)
      : null;
    resizeObserver?.observe(shell);
    window.addEventListener('resize', resizeCanvas, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);
    map.on('move', requestDraw);
    map.on('zoom', requestDraw);
    map.on('zoomstart', handleZoomStart);
    map.on('zoomend', handleZoomEnd);
    map.on('resize', resizeCanvas);
    resizeCanvas();
    requestDraw();

    return () => {
      disposed = true;
      if (frameId) window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', resizeCanvas);
      document.removeEventListener('visibilitychange', handleVisibility);
      map.off('move', requestDraw);
      map.off('zoom', requestDraw);
      map.off('zoomstart', handleZoomStart);
      map.off('zoomend', handleZoomEnd);
      map.off('resize', resizeCanvas);
      context.clearRect(0, 0, width, height);
    };
  }, [winterThemeEnabled, adminMode, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;
    const handleClick = event => {
      if (!pickModeRef.current) return;

      const candidateLayers = map.getLayer(OSM_CANDIDATE_CORE_LAYER)
        ? [OSM_CANDIDATE_CORE_LAYER] : [];
      const touchLike = window.matchMedia?.('(pointer: coarse)').matches;
      const hitRadius = touchLike ? 27 : 18;
      const previousTap = lastMapCandidateTapRef.current;
      const previousCandidate = previousTap?.key
        ? candidateByKeyRef.current.get(String(previousTap.key))
        : null;
      const isSameRapidTap = previousCandidate
        && Date.now() - previousTap.at <= 520
        && Math.hypot(
          previousTap.point.x - event.point.x,
          previousTap.point.y - event.point.y
        ) <= hitRadius + 14;
      if (isSameRapidTap) {
        onCandidateSelectRef.current?.(previousCandidate, event.point);
        return;
      }

      const candidateFeatures = candidateLayers.length
        ? map.queryRenderedFeatures([
            [event.point.x - hitRadius, event.point.y - hitRadius],
            [event.point.x + hitRadius, event.point.y + hitRadius]
          ], { layers: candidateLayers })
        : [];
      const nearestCandidate = candidateFeatures
        .map(feature => {
          const key = feature.properties?.candidateKey;
          const place = key != null ? candidateByKeyRef.current.get(String(key)) : null;
          if (!place) return null;
          const screenPoint = map.project([Number(place.lng), Number(place.lat)]);
          return {
            place,
            distance: Math.hypot(screenPoint.x - event.point.x, screenPoint.y - event.point.y)
          };
        })
        .filter(item => item && item.distance <= hitRadius + 7)
        .sort((a, b) => a.distance - b.distance)[0]?.place;

      if (nearestCandidate) {
        onCandidateSelectRef.current?.(nearestCandidate, event.point);
        return;
      }

      // During the camera flight the selected pin can move away from the first
      // tap's screen position. Keep the second tap tied to that same candidate.
      const selectedKey = selectedCandidateKeyRef.current;
      const selectedCandidate = selectedKey != null
        ? candidateByKeyRef.current.get(String(selectedKey))
        : null;
      if (selectedCandidate) {
        const selectedScreenPoint = map.project([
          Number(selectedCandidate.lng),
          Number(selectedCandidate.lat)
        ]);
        const distanceToSelected = Math.hypot(
          selectedScreenPoint.x - event.point.x,
          selectedScreenPoint.y - event.point.y
        );
        const previousTap = lastMapCandidateTapRef.current;
        const sameScreenPosition = previousTap?.key === selectedKey
          && Date.now() - previousTap.at <= 520
          && Math.hypot(
            previousTap.point.x - event.point.x,
            previousTap.point.y - event.point.y
          ) <= hitRadius + 14;
        if (distanceToSelected <= hitRadius + 14 || sameScreenPosition) {
          onCandidateSelectRef.current?.(selectedCandidate, event.point);
          return;
        }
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
    if (!map || !mapReady) return;

    if (selectedPlace?.lat != null && selectedPlace?.lng != null) {
      if (!preSelectionCameraRef.current) {
        const center = map.getCenter();
        preSelectionCameraRef.current = {
          center: center.toArray(),
          zoom: map.getZoom(),
          bearing: map.getBearing(),
          pitch: map.getPitch()
        };
      }
      const mobileOffset = map.getContainer().clientWidth <= 760
        ? [0, -Math.round(map.getContainer().clientHeight * 0.18)]
        : [0, 0];
      map.flyTo({
        center: [Number(selectedPlace.lng), Number(selectedPlace.lat)],
        offset: mobileOffset,
        zoom: Math.max(map.getZoom(), 14),
        duration: 860,
        essential: true,
        easing: value => 1 - Math.pow(1 - value, 3)
      });
      return;
    }

    if (preSelectionCameraRef.current) {
      const previous = preSelectionCameraRef.current;
      map.flyTo({
        center: previous.center,
        zoom: previous.zoom,
        bearing: previous.bearing,
        pitch: previous.pitch,
        duration: 680,
        essential: true,
        easing: value => 1 - Math.pow(1 - value, 3)
      });
      preSelectionCameraRef.current = null;
    }
  }, [mapReady, selectedPlace?.id, selectedPlace?.lat, selectedPlace?.lng]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !flyCenter) return;
    map.flyTo({ center: [Number(flyCenter[1]), Number(flyCenter[0])], zoom: 14, duration: 800 });
  }, [mapReady, flyCenter]);

  useEffect(() => {
    if (pickMode) {
      selectedCandidateKeyRef.current = null;
      lastMapCandidateTapRef.current = null;
      setSelectedCandidateKey(null);
      setSearchMessage('Приблизь карту к району и нажми «Найти маки здесь» или выбери точку вручную.');
    } else {
      selectedCandidateKeyRef.current = null;
      lastMapCandidateTapRef.current = null;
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
      name: selected.name || 'Мак',
      source: selected.source || (selected.osm_id ? 'osm' : 'manual'),
      source_id: selected.source_id || (selected.osm_id
        ? `${selected.osm_type || 'node'}:${selected.osm_id}`
        : `coord:${Number(selected.lat).toFixed(5)}:${Number(selected.lng).toFixed(5)}`)
    });
  }, [onPick]);

  const handleMapPick = useCallback(point => {
    completePick({ ...point, name: 'Мак', source: 'manual' });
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
      selectedCandidateKeyRef.current = null;
      lastMapCandidateTapRef.current = null;
      setSelectedCandidateKey(null);
      setSearchMessage(places.length
        ? `Найдено точек: ${places.length}. Выбери точку на карте или в списке, затем нажми «Добавить мак».`
        : 'В этой области OSM пока не содержит отмеченных ресторанов сети. Можно поставить точку вручную.');
    } catch (error) {
      setSearchMessage(error.message || 'Не удалось связаться с OpenStreetMap.');
    } finally {
      setOsmLoading(false);
    }
  }, [bounds, zoom]);

  const addOsmPlace = useCallback(place => {
    selectedCandidateKeyRef.current = candidateKeyFor(place);
    lastMapCandidateTapRef.current = null;
    setSelectedCandidateKey(selectedCandidateKeyRef.current);
    completePick({
      ...place,
      source: 'osm',
      source_id: `${place.osm_type || 'node'}:${place.osm_id}`
    });
  }, [completePick]);

  const focusOsmPlace = useCallback((place, mapPoint = null) => {
    const key = candidateKeyFor(place);
    const now = Date.now();
    const previousTap = lastMapCandidateTapRef.current;
    const isRapidDoubleTap = Boolean(mapPoint && previousTap?.key === key
      && now - previousTap.at <= 520
      && Math.hypot(
        previousTap.point.x - mapPoint.x,
        previousTap.point.y - mapPoint.y
      ) <= 41);

    if (mapPoint) {
      lastMapCandidateTapRef.current = {
        key,
        at: now,
        point: { x: mapPoint.x, y: mapPoint.y }
      };
    } else {
      lastMapCandidateTapRef.current = null;
    }

    if (isRapidDoubleTap) {
      lastMapCandidateTapRef.current = null;
      addOsmPlace(place);
      return;
    }

    if (selectedCandidateKeyRef.current === key) {
      setSearchMessage('Мак уже выбран. Быстро нажми на выбранную точку ещё раз, чтобы открыть добавление, или нажми на плюс в списке.');
      return;
    }

    selectedCandidateKeyRef.current = key;
    setSelectedCandidateKey(key);
    const map = mapRef.current;
    if (map) {
      map.flyTo({
        center: [Number(place.lng), Number(place.lat)],
        zoom: Math.max(map.getZoom(), 16),
        duration: 650
      });
    }
    setSearchMessage(`Выбран мак: ${displayCandidateName(place.name)}. Для добавления быстро нажми на точку ещё раз или используй плюс в списке.`);
  }, [addOsmPlace]);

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

  // App owns the complete filter pipeline (mine/friend/both/unvisited,
  // rating and text search). Every map tool must use this exact same place set.
  const categoryRestaurants = useMemo(
    () => visibleRestaurants || restaurants || [],
    [visibleRestaurants, restaurants]
  );
  const categoryPlaceIds = useMemo(() => new Set(categoryRestaurants.map(place => place.id)), [categoryRestaurants]);
  const historyRecords = useMemo(() => (visits || []).filter(visit =>
    categoryPlaceIds.has(visit.restaurant_id) &&
    (visit.user_id === currentUserId || members.some(member => member.user_id === visit.user_id)) &&
    visit.visited_on && Number.isFinite(Date.parse(visit.visited_on + 'T12:00:00'))
  ).sort((a, b) => a.visited_on.localeCompare(b.visited_on)),
  [visits, categoryPlaceIds, currentUserId, members]);
  const historyMin = historyRecords.length
    ? Math.floor(Date.parse(historyRecords[0].visited_on + 'T12:00:00') / 86400000) : 0;
  const historyMax = historyRecords.length
    ? Math.floor(Date.parse(historyRecords[historyRecords.length - 1].visited_on + 'T12:00:00') / 86400000) : 0;
  const activeHistoryDay = Math.min(historyMax, Math.max(historyMin, historyValue ?? historyMax));
  const historyPlaceIds = useMemo(() => {
    if (!showHistory) return null;
    const visibleVisitedIds = new Set(historyRecords.filter(visit =>
      Math.floor(Date.parse(visit.visited_on + 'T12:00:00') / 86400000) <= activeHistoryDay
    ).map(visit => visit.restaurant_id));
    if (activeFilter === 'all' || activeFilter === 'unvisited') {
      // Never-visited places are gray recommendations in both the full map
      // history and the "Не был" filter. They are points only, never route stops.
      const groupMemberIds = new Set([currentUserId, ...members.map(member => member.user_id)].filter(Boolean));
      const visitedByGroupIds = new Set((visits || [])
        .filter(visit => groupMemberIds.has(visit.user_id))
        .map(visit => visit.restaurant_id));
      categoryRestaurants.forEach(place => {
        if (!visitedByGroupIds.has(place.id)) visibleVisitedIds.add(place.id);
      });
    }
    return visibleVisitedIds;
  }, [showHistory, activeFilter, categoryRestaurants, historyRecords, activeHistoryDay, visits, members, currentUserId]);

  useEffect(() => {
    onHistoryVisiblePlacesChange?.(historyPlaceIds ? [...historyPlaceIds] : null);
  }, [historyPlaceIds, onHistoryVisiblePlacesChange]);

  const historyDisplayDate = day => day
    ? new Date(day * 86400000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

  // When replaying history, the heatmap must use only visits reached by the timeline.
  // Outside replay mode it continues to represent the complete selected category.
  const heatmapVisits = useMemo(() => {
    if (!showHistory) return visits || [];
    return historyRecords.filter(visit => {
      const timestamp = Date.parse(visit.visited_on + 'T12:00:00');
      return Number.isFinite(timestamp) && Math.floor(timestamp / 86400000) <= activeHistoryDay;
    });
  }, [showHistory, visits, historyRecords, activeHistoryDay]);

  // A two-part visualization: a geographically-scaled soft halo at every visited
  // place, plus a screen-space density field that merges nearby places into hotspots.
  const heatmapFeatures = useMemo(() => {
    const byPlace = new Map();
    heatmapVisits.forEach(visit => {
      if (!visit?.restaurant_id || !categoryPlaceIds.has(visit.restaurant_id)) return;
      const key = String(visit.restaurant_id);
      const current = byPlace.get(key) || { total: 0, users: new Set() };
      current.total += Math.max(1, Number(visit.visit_count) || 1);
      if (visit.user_id) current.users.add(String(visit.user_id));
      byPlace.set(key, current);
    });
    const maximum = Math.max(1, ...Array.from(byPlace.values(), value => value.total));
    return categoryRestaurants.flatMap(place => {
      const stats = byPlace.get(String(place.id));
      const lat = Number(place.lat), lng = Number(place.lng);
      if (!stats || place.lat == null || place.lng == null || !Number.isFinite(lat) ||
        !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return [];
      const rating = ratingAverageForPlace(place, ratings || []);
      // Ratings now have the strongest individual influence: 1★ cools the point,
      // 5★ warms it noticeably, and unrated places stay near the neutral midpoint.
      const ratingWeight = rating === null ? 0.5 : Math.max(0, Math.min(1, (rating - 1) / 4));
      const repeatWeight = Math.min(1, Math.log1p(stats.total) / Math.log1p(maximum));
      const visitorWeight = Math.min(1, stats.users.size / Math.max(1, members.length));
      const weight = Math.min(1, 0.25 + ratingWeight * 0.58 + repeatWeight * 0.11 + visitorWeight * 0.06);
      // Adjust the display radius for Web Mercator latitude distortion. The
      // underlying halo represents roughly the same ground area at every zoom.
      const latitudeScale = Math.min(2.2, Math.max(0.55,
        Math.cos(55 * Math.PI / 180) / Math.max(0.25, Math.cos(lat * Math.PI / 180))));
      return [{
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: { weight, radiusScale: latitudeScale }
      }];
    });
  }, [categoryRestaurants, categoryPlaceIds, heatmapVisits, ratings, members.length]);

  // In history replay, random selection is additionally bounded by the
  // currently visible timeline state, just like map pins and the sidebar list.
  const randomPool = useMemo(() => {
    if (!showHistory || !historyPlaceIds) return categoryRestaurants;
    return categoryRestaurants.filter(place => historyPlaceIds.has(place.id));
  }, [categoryRestaurants, showHistory, historyPlaceIds]);
  const randomCandidates = useMemo(() => randomPool.filter(place =>
    place.lat != null && place.lng != null &&
    Number.isFinite(Number(place.lat)) && Math.abs(Number(place.lat)) <= 90 &&
    Number.isFinite(Number(place.lng)) && Math.abs(Number(place.lng)) <= 180
  ), [randomPool]);

  const chooseRandomPlace = useCallback(() => {
    if (!randomCandidates.length) {
      setRandomNotice('По текущим фильтрам нет маков с координатами.');
      return;
    }
    const place = randomCandidates[Math.floor(Math.random() * randomCandidates.length)];
    setRandomNotice('');
    const map = mapRef.current;
    if (map && Number.isFinite(Number(place.lng)) && Number.isFinite(Number(place.lat))) {
      map.flyTo({ center: [Number(place.lng), Number(place.lat)], zoom: Math.max(map.getZoom(), 12), duration: 560 });
    }
    onSelect(place.id);
  }, [randomCandidates, onSelect]);

  useEffect(() => {
    if (!showHistory || !historyRecords.length) return;
    setHistoryValue(current => current == null || current < historyMin || current > historyMax ? historyMax : current);
  }, [showHistory, historyRecords.length, historyMin, historyMax]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;
    const sourceId = 'mzs-visited-heatmap';
    const haloLayerId = 'mzs-visited-heatmap-halo';
    const layerId = 'mzs-visited-heatmap-layer';
    if (!showHeatmap) {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getLayer(haloLayerId)) map.removeLayer(haloLayerId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
      return undefined;
    }
    const data = { type: 'FeatureCollection', features: heatmapFeatures };
    if (map.getSource(sourceId)) map.getSource(sourceId).setData(data);
    else map.addSource(sourceId, { type: 'geojson', data });
    const firstSymbolLayer = map.getStyle().layers?.find(layer => layer.type === 'symbol')?.id;

    // Persistent soft footprint: at each zoom its pixel radius expands with the
    // map scale, so the represented ground area does not collapse when zooming in.
    if (!map.getLayer(haloLayerId)) map.addLayer({
      id: haloLayerId,
      type: 'circle',
      source: sourceId,
      maxzoom: 20,
      paint: {
        'circle-radius': ['min', 512, ['*', ['get', 'radiusScale'],
          ['interpolate', ['linear'], ['zoom'],
            2, 0.05, 6, 0.2, 8, 0.85, 10, 3.4, 12, 13.5, 14, 54, 16, 216, 17, 432, 18, 512, 20, 512]]],
        'circle-color': ['interpolate', ['linear'], ['get', 'weight'],
          0.25, '#64869b', 0.42, '#829da6', 0.60, '#a5aaa5', 0.78, '#c19c91', 1, '#e65d50'],
        'circle-opacity': ['interpolate', ['linear'], ['get', 'weight'],
          0.25, 0.09, 0.42, 0.13, 0.60, 0.18, 0.78, 0.23, 1, 0.29],
        'circle-blur': 0.88
      }
    }, firstSymbolLayer);

    // Density overlay adds stronger, blended hotspots where visits concentrate.
    if (!map.getLayer(layerId)) map.addLayer({
      id: layerId,
      type: 'heatmap',
      source: sourceId,
      maxzoom: 20,
      paint: {
        'heatmap-weight': ['get', 'weight'],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'],
          2, 1.0, 8, 1.12, 14, 1.28, 18, 1.40, 20, 1.45],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'],
          2, 42, 6, 54, 10, 68, 14, 90, 16, 112, 18, 128, 20, 140],
        'heatmap-opacity': ['interpolate', ['linear'], ['zoom'],
          2, 0.42, 10, 0.48, 16, 0.54, 20, 0.56],
        'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
          0, 'rgba(0,0,0,0)',
          0.035, 'rgba(91,137,164,0.24)',
          0.12, 'rgba(112,159,171,0.34)',
          0.30, 'rgba(151,171,166,0.46)',
          0.52, 'rgba(184,160,159,0.62)',
          0.74, 'rgba(232,174,111,0.78)',
          1, 'rgba(230,93,80,0.88)']
      }
    }, firstSymbolLayer);
    return undefined;
  }, [mapReady, showHeatmap, heatmapFeatures]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;
    const sourceId = 'mzs-visit-history-route';
    const layerId = 'mzs-visit-history-route-line';
    if (!showHistory || showHeatmap) {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
      return undefined;
    }
    const placeById = new Map((restaurants || []).map(place => [place.id, place]));
    const path = [];
    const seen = new Set();
    historyRecords.forEach(visit => {
      const day = Math.floor(Date.parse(visit.visited_on + 'T12:00:00') / 86400000);
      if (day > activeHistoryDay || seen.has(visit.restaurant_id)) return;
      const place = placeById.get(visit.restaurant_id);
      if (!place || !Number.isFinite(Number(place.lng)) || !Number.isFinite(Number(place.lat))) return;
      seen.add(visit.restaurant_id);
      path.push([Number(place.lng), Number(place.lat)]);
    });
    const features = [];
    if (path.length > 1) features.push({
      type: 'Feature', geometry: { type: 'LineString', coordinates: path }, properties: { kind: 'visited' }
    });
    const data = { type: 'FeatureCollection', features };
    if (map.getSource(sourceId)) map.getSource(sourceId).setData(data);
    else map.addSource(sourceId, { type: 'geojson', data });
    if (!map.getLayer(layerId)) map.addLayer({
      id: layerId, type: 'line', source: sourceId,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['match', ['get', 'kind'], 'unvisited', '#9AA3AE',
          activeFilter === 'mine' ? currentUserColor : activeFilter === 'friend' ? (members.find(member => member.user_id !== currentUserId)?.color_hex || groupColor) : groupColor],
        'line-width': 2.3,
        'line-opacity': 0.68,
        'line-dasharray': [1.2, 1.6]
      }
    }, map.getStyle().layers?.find(layer => layer.type === 'symbol')?.id);
    else {
      map.setPaintProperty(layerId, 'line-color', ['match', ['get', 'kind'], 'unvisited', '#9AA3AE',
        activeFilter === 'mine' ? currentUserColor : activeFilter === 'friend' ? (members.find(member => member.user_id !== currentUserId)?.color_hex || groupColor) : groupColor]);
    }
    return undefined;
  }, [mapReady, showHistory, showHeatmap, historyRecords, activeHistoryDay, restaurants, categoryRestaurants, visits, activeFilter, currentUserColor, groupColor, members, currentUserId]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;
    previewPopupRef.current?.remove();
    previewPopupRef.current = null;
    placeMarkersRef.current.forEach(marker => marker.remove());
    placeMarkersRef.current = [];
    if (showHeatmap) return undefined;

    // Map pins mirror the current restaurant list filters.
    const located = (visibleRestaurants || restaurants || []).filter(place => {
      if (place.lat == null || place.lng == null || place.lat === '' || place.lng === '') return false;
      const lat = Number(place.lat);
      const lng = Number(place.lng);
      return (!historyPlaceIds || historyPlaceIds.has(place.id)) && Number.isFinite(lat) && Math.abs(lat) <= 90 &&
        Number.isFinite(lng) && Math.abs(lng) <= 180;
    });
    const addMarker = marker => {
      const element = marker.getElement();
      element.style.display = 'block';
      element.style.visibility = 'visible';
      element.style.opacity = '1';
      element.style.pointerEvents = 'auto';
      marker.addTo(map);
      placeMarkersRef.current.push(marker);
    };
    const clusteringActive = !adminMode && !pickMode && zoom < 11.2 && located.length > 8;
    if (clusteringActive) {
      const grid = new Map();
      const individual = [];
      located.forEach(place => {
        if (place.id === selectedId) { individual.push(place); return; }
        const pixel = map.project([Number(place.lng), Number(place.lat)]);
        const key = Math.floor(pixel.x / 62) + ':' + Math.floor(pixel.y / 62);
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(place);
      });
      grid.forEach(clusterPlaces => {
        if (clusterPlaces.length > 1) {
          addMarker(makeClusterMarker(map, clusterPlaces, members, visits, favorites || [], currentUserId, groupColor, id => onSelectRef.current(id)));
        } else individual.push(clusterPlaces[0]);
      });
      individual.forEach(place => {
        const status = statusForPlace(place, visits, currentUserId, adminMode);
        addMarker(makePlaceMarker(map, place, status, selectedId === place.id,
          id => onSelectRef.current(id), members, visits, ratings || [], favorites || [], currentUserId, groupColor, previewPopupRef));
      });
    } else {
      located.forEach(place => {
        const status = statusForPlace(place, visits, currentUserId, adminMode);
        addMarker(makePlaceMarker(map, place, status, selectedId === place.id,
          id => onSelectRef.current(id), members, visits, ratings || [], favorites || [], currentUserId, groupColor, previewPopupRef));
      });
    }
    return () => {
      previewPopupRef.current?.remove();
      previewPopupRef.current = null;
      placeMarkersRef.current.forEach(marker => marker.remove());
      placeMarkersRef.current = [];
    };
  }, [mapReady, restaurants, visibleRestaurants, visits, ratings, favorites, members, currentUserId, groupColor, selectedId, adminMode, zoom, bounds, historyPlaceIds, pickMode, showHeatmap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !collectionId || fittedCollectionRef.current === collectionId) return;
    const points = (restaurants || []).filter(place => {
      if (place.lat == null || place.lng == null || place.lat === '' || place.lng === '') return false;
      const lat = Number(place.lat);
      const lng = Number(place.lng);
      return Number.isFinite(lat) && Math.abs(lat) <= 90 &&
        Number.isFinite(lng) && Math.abs(lng) <= 180;
    });
    if (!points.length) return;

    fittedCollectionRef.current = collectionId;
    const longitudes = points.map(place => Number(place.lng));
    const latitudes = points.map(place => Number(place.lat));
    const west = Math.min(...longitudes);
    const east = Math.max(...longitudes);
    const south = Math.min(...latitudes);
    const north = Math.max(...latitudes);
    if (points.length === 1 || (west === east && south === north)) {
      map.flyTo({ center: [longitudes[0], latitudes[0]], zoom: 12, duration: 650 });
    } else {
      map.fitBounds([[west, south], [east, north]], {
        padding: { top: 85, right: 85, bottom: 85, left: 85 },
        maxZoom: 12,
        duration: 650
      });
    }
  }, [mapReady, collectionId, restaurants]);

  useEffect(() => {
    onCandidateSelectRef.current = (place, mapPoint) => focusOsmPlace(place, mapPoint || null);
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
              'circle-radius': 14,
              'circle-blur': 0.38,
              'circle-opacity': 0.38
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
              'circle-radius': 6,
              'circle-stroke-color': '#fff4f2',
              'circle-stroke-width': 2,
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

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !pickMode || !selectedCandidateKey) return undefined;

    const place = candidateByKeyRef.current.get(selectedCandidateKey)
      || osmCandidates.find(candidate => candidateKeyFor(candidate) === selectedCandidateKey);
    if (!place) return undefined;

    // Keep the selected candidate aligned with the saved-place active marker:
    // a slightly larger coral core with a soft repeating pulse around it.
    const markerElement = document.createElement('div');
    markerElement.className = 'mzs-osm-candidate-selected-marker';
    markerElement.setAttribute('aria-hidden', 'true');

    const core = document.createElement('span');
    core.className = 'mzs-osm-candidate-selected-core';
    markerElement.appendChild(core);

    const marker = new MapLibreMarker({ element: markerElement, anchor: 'center' })
      .setLngLat([Number(place.lng), Number(place.lat)])
      .addTo(map);
    marker.getElement().style.zIndex = '30';
    marker.getElement().style.pointerEvents = 'none';

    return () => marker.remove();
  }, [mapReady, pickMode, selectedCandidateKey, osmCandidates]);

  return <div className={pickMode ? 'map-shell pick-mode' : 'map-shell'} ref={shellRef}>
    <div className="maplibre-host" ref={containerRef} />
    {winterThemeEnabled && !adminMode && <canvas className="winter-snowfall" ref={snowfallCanvasRef} aria-hidden="true" />}
    {!pickMode && !adminMode && mapReady && <>
      {!pickMode && !adminMode && mapReady && toolsContainer && createPortal(
        <div className="mzs-map-tools-inline" aria-label="Инструменты карты">
          <div className="map-feature-toolbar">
            <button type="button" className="map-feature-button map-feature-button-disabled"
              disabled aria-disabled="true" aria-pressed="false"
              title="Тепловая карта временно отключена — вернёмся к ней позже"
              aria-label="Тепловая карта, временно отключена"><Flame size={16}/></button>
            <button type="button" className={"map-feature-button" + (showHistory ? " active" : "")}
              onClick={() => { setShowHistory(value => !value); setHistoryValue(null); setRandomNotice(''); }}
              aria-pressed={showHistory} title="История посещений" aria-label="История посещений"><History size={16}/></button>
            <button type="button" className="map-feature-button"
              onClick={chooseRandomPlace} title="Случайный мак из выбранного фильтра"
              aria-label="Случайный мак из выбранного фильтра"><Shuffle size={16}/></button>
          </div>
          {randomNotice && <div className="mzs-map-random-notice" role="status">{randomNotice}</div>}
        </div>,
        toolsContainer
      )}
      {showHistory && !pickMode && !adminMode && mapReady && createPortal(
        <div className="mzs-map-timeline" role="group" aria-label="История посещений">
          <div className="mzs-map-timeline-labels">
            <span>{historyDisplayDate(historyMin)}</span>
            <b>{historyDisplayDate(activeHistoryDay)}</b>
            <span>{historyDisplayDate(historyMax)}</span>
          </div>
          {historyRecords.length ? <input className="mzs-map-history-range" type="range"
            min={historyMin} max={Math.max(historyMin + 1, historyMax)} step="1"
            value={activeHistoryDay} onChange={event => setHistoryValue(Number(event.target.value))}
            aria-label="Перемотка истории посещений"/> : <small>Для этого фильтра пока нет дат посещений.</small>}
        </div>,
        shellRef.current
      )}
      {(isOffline || pendingSyncCount > 0 || offlineSyncStatus === "syncing") && <div className={`mzs-map-offline-status ${offlineSyncStatus === "syncing" ? "is-syncing" : pendingSyncCount > 0 ? "has-pending" : "is-offline"}`} role="status">
        <span className="mzs-map-offline-icon">
          {offlineSyncStatus === "syncing"
            ? <LoaderCircle size={15} className="spin"/>
            : pendingSyncCount > 0
              ? <CloudUpload size={15}/>
              : <CloudOff size={15}/>}
        </span>
        <span className="mzs-map-offline-label">
          {offlineSyncStatus === "syncing" ? "Синхронизация" : pendingSyncCount > 0 ? "В очереди: " + pendingSyncCount : "Нет сети"}
        </span>
        {(pendingSyncCount > 0 || isOffline) && <button type="button" className="mzs-map-offline-retry"
          onClick={onSyncNow} disabled={offlineSyncStatus === "syncing"}>Повторить</button>}
      </div>}
    </>}
    {adminMode && <button type="button" className="map-fullscreen-button map-admin-exit-button"
      onClick={onExitAdminMap} title="Назад к админ-панели" aria-label="Назад к админ-панели">
      <ArrowLeft size={16}/>
    </button>}
    {!mapReady && !mapError && <div className="map-loading"><LoaderCircle className="spin" size={18} /><span>Загружаем тёмную карту…</span></div>}
    {mapError && <div className="map-load-error">
      <MapPin size={16}/><span>{mapError}</span>
      <button type="button" onClick={retryMap}>Повторить</button>
    </div>}

    {!adminMode && !pickMode && mapReady && restaurants.length === 0 && <div className="map-empty-state">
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
