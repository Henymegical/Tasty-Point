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

const RUSSIAN_CITIES = [
  ['Москва','Москва',55.7558,37.6173],['Санкт-Петербург','Санкт-Петербург',59.9343,30.3351],
  ['Новосибирск','Новосибирская область',55.0084,82.9357],['Екатеринбург','Свердловская область',56.8389,60.6057],
  ['Казань','Республика Татарстан',55.7961,49.1064],['Нижний Новгород','Нижегородская область',56.2965,43.9361],
  ['Челябинск','Челябинская область',55.1644,61.4368],['Самара','Самарская область',53.1959,50.1002],
  ['Омск','Омская область',54.9885,73.3242],['Ростов-на-Дону','Ростовская область',47.2357,39.7015],
  ['Уфа','Республика Башкортостан',54.7388,55.9721],['Красноярск','Красноярский край',56.0153,92.8932],
  ['Пермь','Пермский край',58.0105,56.2502],['Воронеж','Воронежская область',51.6755,39.2089],
  ['Волгоград','Волгоградская область',48.7080,44.5133],['Краснодар','Краснодарский край',45.0355,38.9753],
  ['Саратов','Саратовская область',51.5336,46.0343],['Тюмень','Тюменская область',57.1522,65.5272],
  ['Тольятти','Самарская область',53.5078,49.4204],['Ижевск','Удмуртская Республика',56.8527,53.2115],
  ['Барнаул','Алтайский край',53.3474,83.7784],['Ульяновск','Ульяновская область',54.3142,48.4031],
  ['Иркутск','Иркутская область',52.2864,104.2807],['Хабаровск','Хабаровский край',48.4802,135.0719],
  ['Ярославль','Ярославская область',57.6261,39.8845],['Владивосток','Приморский край',43.1155,131.8855],
  ['Махачкала','Республика Дагестан',42.9849,47.5047],['Томск','Томская область',56.5010,84.9925],
  ['Оренбург','Оренбургская область',51.7682,55.0969],['Кемерово','Кемеровская область',55.3547,86.0873],
  ['Новокузнецк','Кемеровская область',53.7596,87.1216],['Рязань','Рязанская область',54.6292,39.7364],
  ['Астрахань','Астраханская область',46.3497,48.0408],['Набережные Челны','Республика Татарстан',55.7436,52.3958],
  ['Пенза','Пензенская область',53.1950,45.0183],['Липецк','Липецкая область',52.6102,39.5947],
  ['Киров','Кировская область',58.6035,49.6679],['Чебоксары','Чувашская Республика',56.1439,47.2489],
  ['Калининград','Калининградская область',54.7104,20.4522],['Тула','Тульская область',54.1931,37.6173],
  ['Курск','Курская область',51.7304,36.1926],['Ставрополь','Ставропольский край',45.0445,41.9691],
  ['Сочи','Краснодарский край',43.5855,39.7231],['Белгород','Белгородская область',50.5997,36.5983],
  ['Сургут','Ханты-Мансийский автономный округ',61.2540,73.3962],['Архангельск','Архангельская область',64.5393,40.5187],
  ['Мурманск','Мурманская область',68.9585,33.0827],['Якутск','Республика Саха (Якутия)',62.0355,129.6755],
  ['Грозный','Чеченская Республика',43.3178,45.6982],['Смоленск','Смоленская область',54.7826,32.0453],
  ['Брянск','Брянская область',53.2434,34.3642],['Владимир','Владимирская область',56.1290,40.4066],
  ['Череповец','Вологодская область',59.1269,37.9091],['Таганрог','Ростовская область',47.2095,38.9358],
  ['Нижнекамск','Республика Татарстан',55.6314,51.8145],['Химки','Московская область',55.8887,37.4304],
  ['Подольск','Московская область',55.4312,37.5458],['Королёв','Московская область',55.9222,37.8546],
  ['Балашиха','Московская область',55.7963,37.9382],['Мытищи','Московская область',55.9106,37.7364],
  ['Одинцово','Московская область',55.6780,37.2777],['Красногорск','Московская область',55.8310,37.3290],
  ['Энгельс','Саратовская область',51.4855,46.1267],['Волжский','Волгоградская область',48.7978,44.7462],
  ['Кострома','Костромская область',57.7679,40.9269],['Петрозаводск','Республика Карелия',61.7891,34.3596],
  ['Вологда','Вологодская область',59.2205,39.8915],['Орёл','Орловская область',52.9703,36.0635],
  ['Иваново','Ивановская область',56.9972,40.9737],['Тверь','Тверская область',56.8587,35.9176],
  ['Севастополь','Севастополь',44.6167,33.5254],['Симферополь','Республика Крым',44.9521,34.1024]
].map(([name, region, lat, lon]) => ({ name, region, lat, lon }));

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
  const [flyCenter, setFlyCenter] = useState(null);
  const [showCitySuggestions, setShowCitySuggestions] = useState(false);
  const [selectedCity, setSelectedCity] = useState('');
  const cityMatches = useMemo(() => {
    const query = locationQuery.trim().toLocaleLowerCase('ru');
    return query ? RUSSIAN_CITIES.filter(city => city.name.toLocaleLowerCase('ru').includes(query)).slice(0, 7) : [];
  }, [locationQuery]);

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

  const chooseCity = useCallback(city => {
    setLocationQuery(city.name);
    setSelectedCity(city.name);
    setFlyCenter([city.lat, city.lon]);
    setCandidates([]);
    setShowCitySuggestions(false);
    setSearchMessage(`Карта перемещена: ${city.name}. Приблизь нужный район и нажми «Найти маки здесь».`);
  }, []);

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
            onPick({ ...place, cityFallback: selectedCity });
          }}}
        />
      )}
    </MapContainer>

    {pickMode && <div className="map-picker-panel">
      <div className="map-city-search">
        <Search size={15} />
        <input
          value={locationQuery}
          onFocus={() => setShowCitySuggestions(true)}
          onChange={event => { setLocationQuery(event.target.value); setShowCitySuggestions(true); setSelectedCity(''); }}
          placeholder="Найти город России…"
          aria-label="Найти город России"
        />
        {showCitySuggestions && cityMatches.length > 0 && <div className="map-city-suggestions">
          {cityMatches.map(city => <button type="button" key={city.name} onClick={() => chooseCity(city)}>
            <b>{city.name}</b><small>{city.region}</small>
          </button>)}
        </div>}
      </div>
      <div className="map-picker-actions">
        <button className="map-picker-secondary" onClick={locateMe} type="button"><Crosshair size={14} /> Рядом со мной</button>
        <button className="map-picker-primary" onClick={findRestaurants} type="button" disabled={searching || zoom < 11}>
          {searching ? <LoaderCircle size={14} className="spin" /> : <Store size={14} />}
          {searching ? 'Ищем…' : 'Найти маки здесь'}
        </button>
      </div>
      <div className="map-picker-message">
        {searchMessage || (zoom < 11 ? 'Выбери город из списка и приблизь нужный район.' : 'Покажем рестораны в видимой области карты.')}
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
