import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AttributionControl, Map as MapLibreMap, Marker as MapLibreMarker, Popup as MapLibrePopup, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { ArrowLeft, MapPin, Search, Store, LoaderCircle, MapPinned, Plus, Compass, Flame, Shuffle, History, X } from 'lucide-react';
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

function makePlaceMarker(map, place, status, active, onSelect, members, visits, ratings, favorites, currentUserId, previewPopupRef) {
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
    element.style.setProperty('--favorite-ring-color', primaryFavorite?.color_hex || '#B8A09F');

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

function makeClusterMarker(map, places, members, visits, favorites, currentUserId, onSelect) {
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
    button.style.setProperty('--favorite-ring-color', favoriteMembers[0]?.color_hex || '#B8A09F');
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
  currentUserColor = '#B8A09F', groupColor = '#B8A09F', toolsContainer = null
}) {
  const containerRef = useRef(null);
  const shellRef = useRef(null);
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
  const [historyScope, setHistoryScope] = useState('mine');
  const [historyValue, setHistoryValue] = useState(null);
  const [showRandomPicker, setShowRandomPicker] = useState(false);
  const [randomMode, setRandomMode] = useState('group-unvisited');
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

  const historyGroupStart = historyScope === 'group' && members.length
    ? Math.max(...members.map(member => Date.parse(member.joined_at || '')).filter(Number.isFinite))
    : null;
  const historyGroupStartDate = Number.isFinite(historyGroupStart)
    ? new Date(historyGroupStart).toISOString().slice(0, 10)
    : null;
  const historyRecords = useMemo(() => {
    return (visits || []).filter(visit => (historyScope === 'group' || visit.user_id === currentUserId)
      && (visit.user_id === currentUserId || members.some(member => member.user_id === visit.user_id))
      && (historyScope !== 'group' || !historyGroupStartDate || visit.visited_on >= historyGroupStartDate)
      && visit.visited_on && Number.isFinite(Date.parse(visit.visited_on + 'T12:00:00')))
      .sort((a, b) => a.visited_on.localeCompare(b.visited_on));
  }, [visits, historyScope, currentUserId, members, historyGroupStartDate]);

  const historyMin = historyRecords.length
    ? Math.floor(Date.parse(historyRecords[0].visited_on + 'T12:00:00') / 86400000) : 0;
  const historyMax = historyRecords.length
    ? Math.floor(Date.parse(historyRecords[historyRecords.length - 1].visited_on + 'T12:00:00') / 86400000) : 0;
  const activeHistoryDay = Math.min(historyMax, Math.max(historyMin, historyValue ?? historyMax));
  const historyPlaceIds = useMemo(() => {
    if (!showHistory) return null;
    return new Set(historyRecords.filter(visit =>
      Math.floor(Date.parse(visit.visited_on + 'T12:00:00') / 86400000) <= activeHistoryDay
    ).map(visit => visit.restaurant_id));
  }, [showHistory, historyRecords, activeHistoryDay]);
  const historyDisplayDate = day => day
    ? new Date(day * 86400000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

  // Aggregate visits by place once. Every visited, geocoded place contributes
  // a visible heat point, even when it has only one recorded visit.
  const heatmapFeatures = useMemo(() => {
    const byPlace = new Map();
    (visits || []).forEach(visit => {
      if (!visit?.restaurant_id) return;
      const key = String(visit.restaurant_id);
      const current = byPlace.get(key) || { total: 0, users: new Set() };
      current.total += Math.max(1, Number(visit.visit_count) || 1);
      if (visit.user_id) current.users.add(String(visit.user_id));
      byPlace.set(key, current);
    });
    const maximum = Math.max(1, ...Array.from(byPlace.values(), value => value.total));
    return (restaurants || []).flatMap(place => {
      const stats = byPlace.get(String(place.id));
      const lat = Number(place.lat), lng = Number(place.lng);
      if (!stats || place.lat == null || place.lng == null || !Number.isFinite(lat) ||
        !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return [];
      const rating = ratingAverageForPlace(place, ratings || []);
      const ratingWeight = rating === null ? 0.12 : rating / 5;
      const repeatWeight = Math.min(1, Math.log1p(stats.total) / Math.log1p(maximum));
      const visitorWeight = Math.min(1, stats.users.size / Math.max(1, members.length));
      const weight = Math.min(1, 0.56 + ratingWeight * 0.20 + repeatWeight * 0.16 + visitorWeight * 0.08);
      return [{
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: { weight }
      }];
    });
  }, [restaurants, visits, ratings, members.length]);

  const randomCandidates = useMemo(() => {
    const friendId = members.find(member => member.user_id !== currentUserId)?.user_id;
    return (restaurants || []).filter(place => {
      const placeVisits = visits.filter(visit => visit.restaurant_id === place.id);
      if (randomMode === 'group-unvisited') return placeVisits.length === 0;
      if (randomMode === 'mine-visited') return placeVisits.some(visit => visit.user_id === currentUserId);
      if (randomMode === 'both-visited') return Boolean(friendId)
        && placeVisits.some(visit => visit.user_id === currentUserId)
        && placeVisits.some(visit => visit.user_id === friendId);
      if (randomMode === 'friend-unvisited') return Boolean(friendId) && !placeVisits.some(visit => visit.user_id === friendId);
      return false;
    });
  }, [restaurants, visits, members, currentUserId, randomMode]);

  const chooseRandomPlace = useCallback(() => {
    if (!randomCandidates.length) { setRandomNotice('В этой категории пока нет подходящих маков.'); return; }
    const place = randomCandidates[Math.floor(Math.random() * randomCandidates.length)];
    setShowRandomPicker(false);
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
    const layerId = 'mzs-visited-heatmap-layer';
    if (!showHeatmap) {
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
      return undefined;
    }
    const data = { type: 'FeatureCollection', features: heatmapFeatures };
    if (map.getSource(sourceId)) map.getSource(sourceId).setData(data);
    else map.addSource(sourceId, { type: 'geojson', data });
    if (!map.getLayer(layerId)) {
      const firstSymbolLayer = map.getStyle().layers?.find(layer => layer.type === 'symbol')?.id;
      map.addLayer({
        id: layerId,
        type: 'heatmap',
        source: sourceId,
        // The previous layer ended at zoom 14 and faded to zero there. Keep
        // the visualization active throughout the normal map zoom range.
        maxzoom: 20,
        paint: {
          'heatmap-weight': ['get', 'weight'],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'],
            2, 1.35, 8, 1.85, 14, 2.45, 18, 2.85, 20, 3.0],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'],
            2, 28, 6, 40, 11, 56, 15, 70, 19, 82],
          'heatmap-opacity': ['interpolate', ['linear'], ['zoom'],
            2, 0.86, 10, 0.82, 16, 0.74, 20, 0.62],
          'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(0,0,0,0)',
            0.06, 'rgba(89,140,170,0.56)',
            0.24, 'rgba(116,173,179,0.72)',
            0.48, 'rgba(184,160,159,0.82)',
            0.72, 'rgba(241,186,100,0.91)',
            1, 'rgba(230,93,80,0.98)']
        }
      }, firstSymbolLayer);
    }
    return undefined;
  }, [mapReady, showHeatmap, heatmapFeatures]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;
    const sourceId = 'mzs-visit-history-route';
    const layerId = 'mzs-visit-history-route-line';
    if (!showHistory) {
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
    const data = { type: 'FeatureCollection', features: path.length > 1 ? [{
      type: 'Feature', geometry: { type: 'LineString', coordinates: path }, properties: {}
    }] : [] };
    if (map.getSource(sourceId)) map.getSource(sourceId).setData(data);
    else map.addSource(sourceId, { type: 'geojson', data });
    if (!map.getLayer(layerId)) map.addLayer({
      id: layerId, type: 'line', source: sourceId,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': historyScope === 'mine' ? currentUserColor : groupColor,
        'line-width': 2.25, 'line-opacity': 0.66, 'line-dasharray': [1.2, 1.6] }
    }, map.getStyle().layers?.find(layer => layer.type === 'symbol')?.id);
    else map.setPaintProperty(layerId, 'line-color', historyScope === 'mine' ? currentUserColor : groupColor);
    return undefined;
  }, [mapReady, showHistory, historyRecords, activeHistoryDay, restaurants, historyScope, currentUserColor, groupColor]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return undefined;
    previewPopupRef.current?.remove();
    previewPopupRef.current = null;
    placeMarkersRef.current.forEach(marker => marker.remove());
    placeMarkersRef.current = [];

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
          addMarker(makeClusterMarker(map, clusterPlaces, members, visits, favorites || [], currentUserId, id => onSelectRef.current(id)));
        } else individual.push(clusterPlaces[0]);
      });
      individual.forEach(place => {
        const status = statusForPlace(place, visits, currentUserId, adminMode);
        addMarker(makePlaceMarker(map, place, status, selectedId === place.id,
          id => onSelectRef.current(id), members, visits, ratings || [], favorites || [], currentUserId, previewPopupRef));
      });
    } else {
      located.forEach(place => {
        const status = statusForPlace(place, visits, currentUserId, adminMode);
        addMarker(makePlaceMarker(map, place, status, selectedId === place.id,
          id => onSelectRef.current(id), members, visits, ratings || [], favorites || [], currentUserId, previewPopupRef));
      });
    }
    return () => {
      previewPopupRef.current?.remove();
      previewPopupRef.current = null;
      placeMarkersRef.current.forEach(marker => marker.remove());
      placeMarkersRef.current = [];
    };
  }, [mapReady, restaurants, visibleRestaurants, visits, ratings, favorites, members, currentUserId, selectedId, adminMode, zoom, bounds, historyPlaceIds, pickMode]);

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
    {!pickMode && !adminMode && mapReady && <>
      {!pickMode && !adminMode && mapReady && toolsContainer && createPortal(
        <section className="mzs-map-tools-panel" aria-label="Инструменты карты">
          <div className="mzs-map-tools-heading">
            <div><b>Инструменты карты</b><small>Визуализация и навигация</small></div>
            <span>МЗС</span>
          </div>
          <div className="map-feature-toolbar">
            <button type="button" className={"map-feature-button" + (showHeatmap ? " active" : "")}
              onClick={() => setShowHeatmap(value => !value)} aria-pressed={showHeatmap} title="Тепловая карта посещений">
              <Flame size={16}/><span>Тепловая карта</span>
            </button>
            <button type="button" className={"map-feature-button" + (showHistory ? " active" : "")}
              onClick={() => { setShowHistory(value => !value); setShowRandomPicker(false); }}
              aria-pressed={showHistory} title="История посещений">
              <History size={16}/><span>История</span>
            </button>
            <button type="button" className={"map-feature-button" + (showRandomPicker ? " active" : "")}
              onClick={() => { setShowRandomPicker(value => !value); setShowHistory(false); }}
              aria-expanded={showRandomPicker} title="Случайный мак">
              <Shuffle size={16}/><span>Случайный мак</span>
            </button>
          </div>
          {showHeatmap && <div className="mzs-heatmap-legend" aria-live="polite">
            <span>Плотность посещений</span><i/>
            <small>{heatmapFeatures.length
              ? "Отмечено мест: " + heatmapFeatures.length + ". Учитываются оценки и повторы."
              : "Пока нет посещённых мест с координатами для тепловой карты."}</small>
          </div>}
          {showHistory && <div className="mzs-map-history-panel">
            <div className="mzs-map-history-head">
              <span><History size={13}/> История карты</span>
              <button type="button" onClick={() => setShowHistory(false)} aria-label="Закрыть историю"><X size={14}/></button>
            </div>
            <div className="mzs-map-history-scopes">
              <button type="button" className={historyScope === "mine" ? "active" : ""} onClick={() => { setHistoryScope("mine"); setHistoryValue(null); }}>Моя</button>
              <button type="button" className={historyScope === "group" ? "active" : ""} onClick={() => { setHistoryScope("group"); setHistoryValue(null); }}>Группа</button>
            </div>
            {historyRecords.length ? <>
              <div className="mzs-map-history-dates"><span>{historyDisplayDate(historyMin)}</span><b>{historyDisplayDate(activeHistoryDay)}</b><span>{historyDisplayDate(historyMax)}</span></div>
              <input className="mzs-map-history-range" type="range" min={historyMin} max={Math.max(historyMin + 1, historyMax)}
                step="1" value={activeHistoryDay} onChange={event => setHistoryValue(Number(event.target.value))}
                aria-label="Перемотка истории посещений"/>
              <small>{(() => { const count = new Set(historyRecords.filter(visit => Math.floor(Date.parse(visit.visited_on + "T12:00:00") / 86400000) <= activeHistoryDay).map(visit => visit.restaurant_id)).size; return count + ' ' + makWord(count) + ' на карте'; })()}</small>
            </> : <p>Пока нет посещений с указанными датами.</p>}
          </div>}
          {showRandomPicker && <div className="mzs-map-random-panel">
            <div className="mzs-map-history-head">
              <span><Shuffle size={13}/> Случайный мак</span>
              <button type="button" onClick={() => setShowRandomPicker(false)} aria-label="Закрыть выбор"><X size={14}/></button>
            </div>
            <label><input type="radio" name="mzs-random-mode" checked={randomMode === "group-unvisited"} onChange={() => { setRandomMode("group-unvisited"); setRandomNotice(""); }}/>
              <span><b>Никто в группе не посещал</b><small>Среди всех сохранённых в группе мест</small></span>
            </label>
            <label><input type="radio" name="mzs-random-mode" checked={randomMode === "mine-visited"} onChange={() => { setRandomMode("mine-visited"); setRandomNotice(""); }}/>
              <span><b>Я уже посещал</b><small>Из твоих посещённых маков</small></span>
            </label>
            <label><input type="radio" name="mzs-random-mode" checked={randomMode === "both-visited"} onChange={() => { setRandomMode("both-visited"); setRandomNotice(""); }}/>
              <span><b>Посещали оба</b><small>Места, где были ты и друг</small></span>
            </label>
            <label><input type="radio" name="mzs-random-mode" checked={randomMode === "friend-unvisited"} onChange={() => { setRandomMode("friend-unvisited"); setRandomNotice(""); }}/>
              <span><b>Друг ещё не посещал</b><small>Места без отметки второго участника</small></span>
            </label>
            <div className="mzs-map-random-footer">
              <small>{randomCandidates.length} {placeWord(randomCandidates.length)}</small>
              <button type="button" className="map-feature-button active" onClick={chooseRandomPlace} disabled={!randomCandidates.length}>
                Выбрать <Shuffle size={14}/>
              </button>
            </div>
            {randomNotice && <p>{randomNotice}</p>}
          </div>}
        </section>,
        toolsContainer
      )}
      {(isOffline || pendingSyncCount > 0 || offlineSyncStatus === "syncing") && <div className="mzs-map-offline-status" role="status">
        <span className="mzs-map-offline-dot"/>
        {offlineSyncStatus === "syncing" ? "Синхронизация…" : pendingSyncCount ? "Ожидают отправки: " + pendingSyncCount : "Офлайн · сохранённая карта"}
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
