import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowDownRight, ArrowLeft, ArrowRight, BadgeCheck, CalendarDays, Check,
  CheckCheck, ChevronDown, ChevronRight, CircleHelp, Coffee, Compass, Copy, ExternalLink,
  Filter, Flame, Heart, Info, Layers3, LogIn, LogOut, Map as MapIcon, MapPin, Menu,
  MoreHorizontal, Plus, Search, Settings2, Share2, ShieldCheck, SlidersHorizontal,
  Sparkles, Store, Trash2, TrendingUp, User, UserRound, Users, X, LoaderCircle
} from 'lucide-react';
import MapView from './components/MapView.jsx';
import {
  DEMO_STORAGE_KEY, formatDate, getOsmUrl, isSupabaseConfigured, readDemoState,
  saveDemoState, supabase
} from './lib.js';

const today = () => new Date().toISOString().slice(0, 10);
const EMPTY_PLACE = { name: 'Вкусно — и точка', city: '', region: '', address: '', lat: '', lng: '', visitNow: true, visitedOn: today(), note: '' };

function cx(...values) { return values.filter(Boolean).join(' '); }

function AuthScreen() {
  const [isSignup, setIsSignup] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function submit(event) {
    event.preventDefault(); setError(''); setMessage(''); setBusy(true);
    try {
      if (isSignup) {
        const { data, error: authError } = await supabase.auth.signUp({ email: email.trim(), password });
        if (authError) throw authError;
        if (!data.session) setMessage('Письмо для подтверждения отправлено. Подтверди почту и вернись сюда.');
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (authError) throw authError;
      }
    } catch (err) { setError(err.message || 'Не получилось войти. Проверь данные.'); }
    finally { setBusy(false); }
  }

  return <div className="auth-screen">
    <div className="auth-art">
      <div className="auth-glow" />
      <div className="auth-logo"><FriesMark /><span>НАШИ МАКИ</span></div>
      <div className="auth-copy">
        <div className="eyebrow"><span className="eyebrow-dot" /> ВАША ОБЩАЯ КАРТА ПРИКЛЮЧЕНИЙ</div>
        <h1>Сколько маков<br /><em>мы уже собрали?</em></h1>
        <p>Отмечайте места, где вы были, открывайте новые города и собирайте свою карту поездок по России.</p>
      </div>
      <div className="auth-stamp"><span>2 FRIENDS</span><strong>∞</strong><span>MEMORIES</span></div>
      <div className="auth-bottom"><span>Сделано для двоих</span><span>•</span><span>Синхронизация между устройствами</span></div>
    </div>
    <div className="auth-form-side">
      <div className="auth-form-wrap">
        <div className="mobile-auth-logo"><FriesMark /><b>НАШИ МАКИ</b></div>
        <div className="form-kicker">ВАШ ЛИЧНЫЙ АРХИВ ПОЕЗДОК</div>
        <h2>{isSignup ? 'Создать аккаунт' : 'С возвращением'}</h2>
        <p className="muted">{isSignup ? 'Создай аккаунт, открой свою первую группу и пригласи одного человека.' : 'Войдите, чтобы продолжить отмечать ваши места.'}</p>
        <form onSubmit={submit} className="auth-fields">
          <label>Электронная почта<input type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} /></label>
          <label>Пароль<input type="password" autoComplete={isSignup ? 'new-password' : 'current-password'} required minLength={6} placeholder="Не менее 6 символов" value={password} onChange={e => setPassword(e.target.value)} /></label>
          {error && <div className="form-error">{error}</div>}
          {message && <div className="form-success">{message}</div>}
          <button className="button primary full" disabled={busy}>{busy ? 'Подожди…' : isSignup ? 'Создать аккаунт' : 'Войти'} <ArrowRight size={17} /></button>
        </form>
        <div className="auth-switch">{isSignup ? 'Уже есть аккаунт?' : 'Впервые здесь?'} <button onClick={() => { setIsSignup(!isSignup); setError(''); setMessage(''); }}>{isSignup ? 'Войти' : 'Создать аккаунт'}</button></div>
        <div className="auth-security"><ShieldCheck size={15} /> Данные доступны только участникам вашей коллекции</div>
      </div>
    </div>
  </div>;
}

function FriesMark({ small = false }) {
  return <div className={cx('fries-mark', small && 'small')}><span /><span /><span /><i /></div>;
}

function GroupSetup({ user, onCreate, onJoin, onSignOut }) {
  const [tab, setTab] = useState('create');
  const [name, setName] = useState('Наши Маки');
  const [displayName, setDisplayName] = useState(user?.email?.split('@')[0] || 'Я');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  async function run() {
    setBusy(true); setError(''); setInfo('');
    try {
      if (tab === 'create') await onCreate(name.trim() || 'Наши Маки', displayName.trim() || 'Я');
      else await onJoin(code.trim().toUpperCase(), displayName.trim() || 'Друг');
    } catch (err) { setError(err.message || 'Не получилось выполнить действие.'); }
    finally { setBusy(false); }
  }

  return <div className="setup-screen">
    <div className="setup-card">
      <div className="setup-brand"><FriesMark /><span>НАШИ МАКИ</span></div>
      <div className="setup-icon"><Users size={23} /></div>
      <div className="form-kicker">ПОЧТИ ГОТОВО</div>
      <h1>Соберём вашу<br /><em>общую коллекцию</em></h1>
      <p className="muted">Каждая группа — это ты и ещё один человек. Создай свою или вступи по коду.</p>
      <div className="segmented">
        <button className={tab === 'create' ? 'active' : ''} onClick={() => { setTab('create'); setError(''); }}>Создать новую</button>
        <button className={tab === 'join' ? 'active' : ''} onClick={() => { setTab('join'); setError(''); }}>Ввести код</button>
      </div>
      <div className="setup-fields">
        <label>Как тебя называть<input value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Например, Егор" maxLength={24} /></label>
        {tab === 'create' ? <label>Название коллекции<input value={name} onChange={e => setName(e.target.value)} maxLength={40} /></label> : <label>Код приглашения друга<input className="invite-input" value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="Например, 8F2KQ9" maxLength={10} /></label>}
        {error && <div className="form-error">{error}</div>}
        {info && <div className="form-success">{info}</div>}
        <button className="button primary full" onClick={run} disabled={busy || (tab === 'join' && !code.trim())}>{busy ? 'Подожди…' : tab === 'create' ? 'Создать коллекцию' : 'Присоединиться'} <ArrowRight size={17} /></button>
      </div>
      <button className="text-button setup-signout" onClick={onSignOut}><LogOut size={14} /> Выйти из аккаунта</button>
    </div>
  </div>;
}

function GroupManager({ groups, current, displayName, onSwitch, onCreate, onJoin, onClose }) {
  const [mode, setMode] = useState('groups');
  const [tab, setTab] = useState('create');
  const [name, setName] = useState('Новая группа');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setBusy(true); setError('');
    try {
      if (tab === 'create') await onCreate(name.trim() || 'Новая группа', displayName || 'Участник');
      else await onJoin(code.trim().toUpperCase(), displayName || 'Участник');
      onClose();
    } catch (err) {
      setError(err.message || 'Не получилось выполнить действие.');
    } finally { setBusy(false); }
  }

  return <Modal title="Твои группы" subtitle="В группе всегда два человека. Твои личные посещения переходят между всеми твоими группами." onClose={onClose} wide>
    <div className="group-manager">
      {mode === 'groups' ? <>
        <div className="group-manager-list">
          {groups.map(group => <button key={group.id} className={`group-manager-item ${current?.id === group.id ? 'active' : ''}`} onClick={() => onSwitch(group.id)}>
            <span className="group-manager-icon"><Users size={17} /></span>
            <span className="group-manager-copy"><b>{group.name}</b><small>{current?.id === group.id ? 'Открыта сейчас' : 'Переключиться на группу'}</small></span>
            {current?.id === group.id ? <Check size={17} /> : <ChevronRight size={17} />}
          </button>)}
        </div>
        <div className="group-manager-footer">
          <button className="button secondary" onClick={() => { setMode('form'); setTab('create'); setError(''); }}><Plus size={15} /> Создать группу</button>
          <button className="button secondary" onClick={() => { setMode('form'); setTab('join'); setError(''); }}><Users size={15} /> Ввести код</button>
        </div>
      </> : <>
        <button className="text-button group-manager-back" onClick={() => { setMode('groups'); setError(''); }}><ArrowLeft size={14} /> Все группы</button>
        <div className="segmented">
          <button className={tab === 'create' ? 'active' : ''} onClick={() => { setTab('create'); setError(''); }}>Создать</button>
          <button className={tab === 'join' ? 'active' : ''} onClick={() => { setTab('join'); setError(''); }}>Вступить по коду</button>
        </div>
        {tab === 'create'
          ? <label>Название группы<input value={name} onChange={event => setName(event.target.value)} maxLength={40} placeholder="Например, Универ" /></label>
          : <label>Код приглашения<input className="invite-input" value={code} onChange={event => setCode(event.target.value.toUpperCase())} maxLength={10} placeholder="Например, 8F2KQ9" /></label>}
        {error && <div className="form-error">{error}</div>}
        <button className="button primary full" onClick={submit} disabled={busy || (tab === 'join' && !code.trim())}>
          {busy ? 'Подожди…' : tab === 'create' ? 'Создать группу' : 'Вступить в группу'} <ArrowRight size={16} />
        </button>
      </>}
    </div>
  </Modal>;
}

function Modal({ title, subtitle, onClose, children, wide = false }) {
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={cx('modal-card', wide && 'wide')}>
      <div className="modal-head"><div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" onClick={onClose}><X size={19} /></button></div>
      {children}
    </div>
  </div>;
}

function PlaceForm({ initial, onSave, onClose, onPick, onResolveAddress, busy }) {
  const [form, setForm] = useState(initial || EMPTY_PLACE);
  const [addressResults, setAddressResults] = useState([]);
  const [addressBusy, setAddressBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const set = (key, value) => setForm(old => ({ ...old, [key]: value }));

  async function findAddress() {
    if (form.address.trim().length < 3) {
      setFormError('Введи город и улицу или полный адрес.');
      return;
    }
    setAddressBusy(true);
    setFormError('');
    setAddressResults([]);
    try {
      const results = await onResolveAddress(form.address.trim());
      setAddressResults(results);
      if (!results.length) setFormError('Адрес не найден. Можно поставить метку вручную на карте.');
    } catch (error) {
      setFormError(error.message || 'Не удалось найти адрес.');
    } finally {
      setAddressBusy(false);
    }
  }

  function chooseAddress(result) {
    const osmType = result.osm_type || '';
    const osmId = result.osm_id || '';
    setForm(old => ({
      ...old,
      address: result.address || result.label || result.name,
      city: result.city || '',
      region: result.region || '',
      lat: String(result.lat),
      lng: String(result.lng),
      source: osmId ? 'osm' : 'manual',
      source_id: osmId ? `${osmType || 'node'}:${osmId}` : `coord:${Number(result.lat).toFixed(5)}:${Number(result.lng).toFixed(5)}`,
      osm_type: osmType,
      osm_id: osmId,
      metadata: {}
    }));
    setAddressResults([]);
    setFormError('');
  }

  async function submit(event) {
    event.preventDefault();
    if (form.lat === '' || form.lng === '') {
      setFormError('Сначала найди адрес или поставь точку на карте — тогда мак появится на карте.');
      return;
    }
    await onSave(form);
  }

  return <Modal title={initial?.id ? 'Изменить место' : 'Добавить мак'} subtitle="Один адрес — одна точка на вашей общей карте." onClose={onClose}>
    <form className="place-form place-form-simple" onSubmit={submit}>
      <div className="place-form-brand"><FriesMark small /><div><b>Вкусно — и точка</b><small>Ресторан на карте</small></div></div>

      <label>Адрес ресторана</label>
      <div className="address-search-row">
        <MapPin size={17} />
        <input
          value={form.address}
          onChange={event => {
            const value = event.target.value;
            setForm(old => ({ ...old, address: value, lat: '', lng: '', city: '', region: '', source: 'manual', source_id: '', osm_type: '', osm_id: '' }));
            setAddressResults([]);
            setFormError('');
          }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); findAddress(); } }}
          required
          placeholder="Город, улица, дом или торговый центр"
          maxLength={180}
        />
        <button type="button" onClick={findAddress} disabled={addressBusy}>
          {addressBusy ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />}
          Найти
        </button>
      </div>

      {addressResults.length > 0 && <div className="address-results">
        {addressResults.map(result => <button type="button" key={result.id} onClick={() => chooseAddress(result)}>
          <span><b>{result.name}</b><small>{result.label}</small></span><MapPin size={15} />
        </button>)}
      </div>}

      <div className={cx('address-map-state', form.lat && form.lng && 'ready')}>
        <div><MapPin size={16} /><span><b>{form.lat && form.lng ? 'Метка готова' : 'Метка на карте'}</b><small>{form.lat && form.lng ? 'Адрес найден, точка появится на карте' : 'Можно выбрать место вручную одним нажатием'}</small></span></div>
        <button type="button" className="button secondary compact" onClick={() => onPick(form)}>
          {form.lat && form.lng ? 'Изменить' : 'Выбрать на карте'}
        </button>
      </div>

      <div className="form-check-line visit-check-simple">
        <label className="checkbox-label">
          <input type="checkbox" checked={form.visitNow} onChange={event => set('visitNow', event.target.checked)} />
          <span className="fake-check"><Check size={12} /></span>
          <span><b>Я здесь уже был</b><small>Моя отметка сразу появится на общей карте</small></span>
        </label>
      </div>

      {formError && <div className="form-error">{formError}</div>}
      <div className="modal-actions">
        <button className="button ghost" type="button" onClick={onClose}>Отмена</button>
        <button className="button primary" disabled={busy || !form.address.trim()}>
          {busy ? 'Сохраняю…' : 'Добавить на карту'} <Plus size={16} />
        </button>
      </div>
    </form>
  </Modal>;
}

function PlaceDetails({ place, visits, members, currentUser, onToggleVisit, onClose, onDelete, busy, onEdit }) {
  const placeVisits = visits.filter(v => v.restaurant_id === place.id);
  const whoVisited = new Set(placeVisits.map(v => v.user_id));
  const myVisit = placeVisits.find(v => v.user_id === currentUser?.id);
  const [note, setNote] = useState(myVisit?.note || '');
  const [date, setDate] = useState(myVisit?.visited_on || today());
  const [showOptions, setShowOptions] = useState(false);
  const osmUrl = getOsmUrl(place);

  return <div className="place-detail">
    <div className="detail-topline"><span className="detail-tag"><Store size={13} /> ВКУСНО — И ТОЧКА</span><div className="detail-actions"><button className="icon-button" title="Редактировать" onClick={onEdit}><SlidersHorizontal size={16} /></button><button className="icon-button" onClick={() => setShowOptions(!showOptions)}><MoreHorizontal size={17} /></button><button className="icon-button" onClick={onClose}><X size={18} /></button></div></div>
    {showOptions && <div className="detail-menu"><button onClick={() => { setShowOptions(false); onDelete(place); }}><Trash2 size={14} /> Удалить место</button></div>}
    <h3>{place.name}</h3>
    <p className="detail-address">{[place.address, place.city, place.region].filter(Boolean).join(', ') || 'Адрес пока не указан'}</p>
    <a className="detail-yandex" href={osmUrl} target="_blank" rel="noreferrer"><MapPin size={14} /> Открыть в OpenStreetMap <ExternalLink size={13} /></a>
    {place.note && <p className="detail-note">“{place.note}”</p>}
    <div className="detail-divider" />
    <div className="detail-section-title"><b>Кто здесь был?</b><span>{whoVisited.size} / {members.length || 2}</span></div>
    <div className="visitor-list">
      {members.map((member, index) => {
        const visit = placeVisits.find(v => v.user_id === member.user_id);
        const isMe = member.user_id === currentUser?.id;
        return <div className="visitor-row" key={member.user_id}>
          <div className={cx('avatar', isMe ? 'avatar-mine' : 'avatar-friend')}>{(member.display_name || '?').slice(0, 1).toUpperCase()}</div>
          <div className="visitor-info"><b>{member.display_name || (isMe ? 'Ты' : 'Друг')}{isMe ? <i>это ты</i> : null}</b><small>{visit ? `Был ${formatDate(visit.visited_on)}` : 'Пока не отмечено'}</small></div>
          {isMe ? <button className={cx('visit-toggle', visit && 'done')} onClick={() => onToggleVisit(place, visit)} disabled={busy}>{visit ? <><Check size={14} /> Был</> : <><Plus size={14} /> Отметить</>}</button> : <span className={cx('visitor-status', visit && 'done')}>{visit ? <Check size={14} /> : '—'}</span>}
        </div>;
      })}
    </div>
    {myVisit && <div className="my-visit-edit">
      <label>Моя дата посещения<input type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} /></label>
      <label>Моя заметка<textarea rows="2" value={note} onChange={e => setNote(e.target.value)} placeholder="Что запомнилось?" /></label>
      <button className="button secondary compact" onClick={() => onToggleVisit(place, myVisit, { visited_on: date, note })}>Сохранить заметку</button>
    </div>}
    {place.lat != null && place.lng != null && <div className="detail-coords"><MapPin size={12} /> {Number(place.lat).toFixed(4)}, {Number(place.lng).toFixed(4)}</div>}
  </div>;
}

function RestaurantRow({ place, visits, members, currentUserId, active, onClick }) {
  const placeVisits = visits.filter(v => v.restaurant_id === place.id);
  const mine = placeVisits.some(v => v.user_id === currentUserId);
  const friend = placeVisits.some(v => v.user_id !== currentUserId);
  const status = mine && friend ? 'both' : mine ? 'mine' : friend ? 'friend' : 'empty';
  const statusText = status === 'both' ? 'Были оба' : status === 'mine' ? 'Только ты' : status === 'friend' ? 'Только друг' : 'Ещё не были';
  return <button className={cx('restaurant-row', active && 'active')} onClick={onClick}>
    <div className={cx('place-thumb', status)}><Store size={17} /></div>
    <div className="restaurant-main">
      <b>{place.name || 'Вкусно — и точка'}</b>
      <span>{[place.address, place.city].filter(Boolean).join(' · ') || 'Адрес не указан'}</span>
      <div className="restaurant-row-meta"><i className={cx('status-dot-small', status)} />{statusText}</div>
    </div>
    <div className="row-avatars">{members.slice(0, 2).map(member => {
      const visited = placeVisits.some(v => v.user_id === member.user_id);
      return <span key={member.user_id} className={cx('mini-avatar', member.user_id === currentUserId ? 'mine' : 'friend', visited && 'checked')}>
        {visited ? <Check size={10} /> : (member.display_name || '?').slice(0, 1).toUpperCase()}
      </span>;
    })}</div>
  </button>;
}

function StatsView({ restaurants, visits, members, currentUser }) {
  const uniqueVisited = new Set(visits.map(v => v.restaurant_id));
  const mine = new Set(visits.filter(v => v.user_id === currentUser?.id).map(v => v.restaurant_id));
  const byPlace = new Map(); visits.forEach(v => byPlace.set(v.restaurant_id, [...(byPlace.get(v.restaurant_id) || []), v.user_id]));
  const together = [...byPlace.values()].filter(ids => new Set(ids).size > 1).length;
  const cities = new Set(restaurants.filter(r => uniqueVisited.has(r.id)).map(r => r.city).filter(Boolean));
  const regions = new Set(restaurants.filter(r => uniqueVisited.has(r.id)).map(r => r.region).filter(Boolean));
  const progress = restaurants.length ? Math.round(uniqueVisited.size / restaurants.length * 100) : 0;
  const recent = [...visits].sort((a, b) => (b.visited_on || '').localeCompare(a.visited_on || '')).slice(0, 5);
  return <div className="stats-page">
    <div className="section-heading"><div><div className="eyebrow">ВАША ИСТОРИЯ</div><h2>Цифры и маршруты</h2><p>Маленькая статистика ваших больших гастрономических приключений.</p></div><div className="stats-icon"><TrendingUp size={22} /></div></div>
    <div className="stats-hero">
      <div><span>ПОСЕЩЁННЫХ ТОЧЕК</span><strong>{uniqueVisited.size.toString().padStart(2, '0')}</strong><small>из {restaurants.length} добавленных</small></div>
      <div className="hero-progress"><div className="progress-ring" style={{ '--progress': `${progress}%` }}><div><b>{progress}%</b><small>готово</small></div></div></div>
      <div className="stats-hero-bottom"><span><i className="legend-dot visited" /> Отмечено хотя бы одним</span><span><i className="legend-dot empty" /> Ещё впереди: {Math.max(0, restaurants.length - uniqueVisited.size)}</span></div>
    </div>
    <div className="stat-cards">
      <div className="stat-card"><div className="stat-card-icon orange"><UserRound size={17} /></div><span>МОИ МАКИ</span><b>{mine.size}</b><small>где я уже был</small></div>
      <div className="stat-card"><div className="stat-card-icon gold"><Heart size={17} /></div><span>ВМЕСТЕ</span><b>{together}</b><small>общие места</small></div>
      <div className="stat-card"><div className="stat-card-icon green"><Compass size={17} /></div><span>ГОРОДА</span><b>{cities.size}</b><small>с посещениями</small></div>
      <div className="stat-card"><div className="stat-card-icon blue"><MapPin size={17} /></div><span>РЕГИОНЫ</span><b>{regions.size}</b><small>охвачено</small></div>
    </div>
    <div className="stats-lower">
      <div className="stats-panel"><div className="panel-title"><div><b>Кто сколько собрал</b><small>Отметки участников</small></div><Users size={17} /></div>
        {members.map((member, index) => {
          const count = new Set(visits.filter(v => v.user_id === member.user_id).map(v => v.restaurant_id)).size;
          const max = Math.max(1, ...members.map(m => new Set(visits.filter(v => v.user_id === m.user_id).map(v => v.restaurant_id)).size));
          return <div className="member-stat" key={member.user_id}><div className={cx('avatar', index === 1 && 'avatar-alt')}>{(member.display_name || '?').slice(0, 1).toUpperCase()}</div><div className="member-stat-main"><div><b>{member.display_name}</b><span>{count}</span></div><div className="mini-progress"><i style={{ width: `${count / max * 100}%` }} /></div></div></div>;
        })}
      </div>
      <div className="stats-panel"><div className="panel-title"><div><b>Последние отметки</b><small>Ваша история посещений</small></div><Activity size={17} /></div>
        {recent.length ? <div className="recent-list">{recent.map((visit, i) => {
          const place = restaurants.find(r => r.id === visit.restaurant_id);
          const member = members.find(m => m.user_id === visit.user_id);
          return <div className="recent-row" key={visit.id || `${visit.restaurant_id}-${i}`}><div className="recent-icon"><Store size={14} /></div><div><b>{place?.city || place?.name || 'Место'}</b><small>{member?.display_name || 'Участник'} · {formatDate(visit.visited_on)}</small></div><ChevronRight size={15} /></div>;
        })}</div> : <div className="empty-recent"><CalendarDays size={22} /><span>Тут появятся ваши первые поездки</span></div>}
      </div>
    </div>
    <div className="stats-footnote"><Info size={14} /> Процент считается от мест, которые вы сами добавили в коллекцию, а не от всех ресторанов сети в России.</div>
  </div>;
}

function ShareModal({ collection, members, isDemo, onClose, onCopy }) {
  return <Modal title="Ваша группа" subtitle="Пригласи одного человека в вашу общую карту." onClose={onClose}>
    <div className="share-preview"><div className="share-avatars">{members.slice(0, 2).map((m, i) => <span className={cx('avatar', i === 1 && 'avatar-alt')} key={m.user_id}>{(m.display_name || '?').slice(0, 1).toUpperCase()}</span>)}</div><div><b>{collection?.name || 'Наши Маки'}</b><small>{members.length} / 2 участника</small></div><BadgeCheck size={18} /></div>
    <div className="invite-code-box"><span>КОД ПРИГЛАШЕНИЯ</span><div><strong>{collection?.invite_code || '—'}</strong><button className="button secondary compact" onClick={onCopy}><Copy size={14} /> Копировать</button></div></div>
    {isDemo ? <div className="demo-note"><Info size={15} /> Сейчас открыт локальный предпросмотр. Чтобы код работал у друга на другом устройстве, подключи Supabase и опубликуй сайт.</div> : <div className="demo-note"><ShieldCheck size={15} /> Код даёт доступ к общей коллекции. Передавай его только другу.</div>}
    <div className="modal-actions"><button className="button primary full" onClick={onCopy}><Share2 size={16} /> Скопировать код приглашения</button></div>
  </Modal>;
}

function ConfirmDelete({ place, onCancel, onConfirm, busy }) {
  return <Modal title="Убрать место из этой группы?" subtitle="В других группах ресторан и личные отметки посещений сохранятся." onClose={onCancel}>
    <div className="delete-summary"><div className="place-thumb not-visited"><Store size={18} /></div><div><b>{place.name}</b><small>{[place.city, place.address].filter(Boolean).join(', ')}</small></div></div>
    <div className="modal-actions"><button className="button ghost" onClick={onCancel}>Оставить</button><button className="button danger" onClick={onConfirm} disabled={busy}>{busy ? 'Убираю…' : 'Убрать из группы'} <Trash2 size={15} /></button></div>
  </Modal>;
}

function App() {
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [isDemo, setIsDemo] = useState(!isSupabaseConfigured);
  const [demoState, setDemoState] = useState(() => readDemoState());
  const [demoActiveUser, setDemoActiveUser] = useState('demo-me');
  const [collection, setCollection] = useState(null);
  const [availableGroups, setAvailableGroups] = useState([]);
  const [showGroupManager, setShowGroupManager] = useState(false);
  const [members, setMembers] = useState([]);
  const [restaurants, setRestaurants] = useState([]);
  const [visits, setVisits] = useState([]);
  const [needsGroup, setNeedsGroup] = useState(false);
  const [view, setView] = useState('map');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editingPlace, setEditingPlace] = useState(null);
  const [showShare, setShowShare] = useState(false);
  const [deletePlace, setDeletePlace] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [pickMode, setPickMode] = useState(false);
  const [pendingPlace, setPendingPlace] = useState(EMPTY_PLACE);
  const noticeTimer = useRef(null);

  const activeUser = isDemo ? { id: demoActiveUser } : currentUser;
  const activeMember = members.find(m => m.user_id === activeUser?.id);

  const notify = useCallback(message => {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 3200);
  }, []);

  const applyDemo = useCallback((next) => {
    setDemoState(next); saveDemoState(next);
    setRestaurants(next.restaurants || []); setVisits(next.visits || []); setMembers(next.members || []); setCollection(next.collection || null);
    setCurrentUser({ id: 'demo-me', email: 'demo@our-macs.local' }); setIsDemo(true); setNeedsGroup(false); setBooting(false);
  }, []);

  const loadGroup = useCallback(async (user, preferredCollectionId = null) => {
    if (!supabase || !user) return;
    const { data: memberships, error: memberError } = await supabase
      .from('members').select('collection_id').eq('user_id', user.id);
    if (memberError) throw memberError;
    if (!memberships?.length) {
      setAvailableGroups([]); setNeedsGroup(true); setBooting(false); return;
    }
    const groupIds = [...new Set(memberships.map(item => item.collection_id))];
    const { data: groupRows, error: groupsError } = await supabase
      .from('collections').select('*').in('id', groupIds).order('created_at', { ascending: true });
    if (groupsError) throw groupsError;
    const groups = groupRows || [];
    setAvailableGroups(groups);

    const remembered = localStorage.getItem('our-macs-current-collection');
    const collectionId = preferredCollectionId && groupIds.includes(preferredCollectionId)
      ? preferredCollectionId
      : remembered && groupIds.includes(remembered) ? remembered : groupIds[0];

    const [{ data: group, error: groupError }, { data: memberRows, error: membersError }, { data: linkRows, error: linksError }] = await Promise.all([
      supabase.from('collections').select('*').eq('id', collectionId).single(),
      supabase.from('members').select('*').eq('collection_id', collectionId).order('joined_at'),
      supabase.from('collection_places').select('restaurant_id, restaurant_catalog(*)')
        .eq('collection_id', collectionId).order('created_at', { ascending: false })
    ]);
    if (groupError) throw groupError;
    if (membersError) throw membersError;
    if (linksError) throw linksError;

    const placeRows = (linkRows || []).map(row => row.restaurant_catalog).filter(Boolean);
    const placeIds = placeRows.map(place => place.id);
    let visitRows = [];
    if (placeIds.length && memberRows?.length) {
      const memberIds = memberRows.map(member => member.user_id);
      const { data, error } = await supabase.from('place_visits').select('*')
        .in('restaurant_id', placeIds).in('user_id', memberIds);
      if (error) throw error;
      visitRows = data || [];
    }
    setCollection(group);
    setMembers(memberRows || []);
    setRestaurants(placeRows);
    setVisits(visitRows);
    setNeedsGroup(false);
    setCurrentUser(user);
    setSession(prev => prev?.user?.id === user.id ? prev : { user });
    setBooting(false);
    localStorage.setItem('our-macs-current-collection', collectionId);
  }, []);

  const refreshGroup = useCallback(async () => {
    if (isDemo) return;
    try { await loadGroup(currentUser, collection?.id); } catch (err) { notify(err.message || 'Ошибка синхронизации'); }
  }, [isDemo, currentUser, collection?.id, loadGroup, notify]);

  useEffect(() => {
    if (!isSupabaseConfigured) { applyDemo(readDemoState()); return; }
    let alive = true;
    supabase.auth.getSession().then(async ({ data, error }) => {
      if (!alive) return;
      if (error) { setBooting(false); return; }
      const user = data.session?.user || null;
      setSession(data.session);
      setCurrentUser(user);
      if (user) {
        try { await loadGroup(user); }
        catch (err) { notify(err.message || 'Не удалось загрузить коллекцию'); setBooting(false); }
      } else setBooting(false);
    });
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!alive) return;
      setSession(nextSession); setCurrentUser(nextSession?.user || null);
      if (!nextSession) { setCollection(null); setAvailableGroups([]); setMembers([]); setRestaurants([]); setVisits([]); setNeedsGroup(false); }
      else setTimeout(() => loadGroup(nextSession.user).catch(err => { notify(err.message); setBooting(false); }), 0);
    });
    return () => { alive = false; authListener.subscription.unsubscribe(); };
  }, [applyDemo, loadGroup, notify]);

  useEffect(() => {
    if (!isDemo || !collection) return;
    saveDemoState({ ...demoState, restaurants, visits, members, collection });
    setDemoState(old => ({ ...old, restaurants, visits, members, collection }));
  }, [isDemo, restaurants, visits, members, collection]);

  useEffect(() => {
    if (isDemo || !collection?.id || !supabase) return;
    const channel = supabase.channel(`our-macs-${collection.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'collection_places', filter: `collection_id=eq.${collection.id}` }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'place_visits' }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'restaurant_catalog' }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members', filter: `collection_id=eq.${collection.id}` }, refreshGroup)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [isDemo, collection?.id, refreshGroup]);

  const createGroup = useCallback(async (name, displayName) => {
    const { data, error } = await supabase.rpc('create_collection', { p_name: name, p_display_name: displayName });
    if (error) throw error;
    const created = Array.isArray(data) ? data[0] : data;
    await loadGroup(currentUser, created?.collection_id);
    if (created?.invite_code) notify(`Группа создана. Код приглашения: ${created.invite_code}`);
    return created?.collection_id;
  }, [currentUser, loadGroup, notify]);

  const joinGroup = useCallback(async (code, displayName) => {
    const { data, error } = await supabase.rpc('join_collection', { p_invite_code: code, p_display_name: displayName });
    if (error) throw error;
    await loadGroup(currentUser, data);
    notify('Ты присоединился к группе!');
    return data;
  }, [currentUser, loadGroup, notify]);

  const switchGroup = useCallback(async (groupId) => {
    if (!currentUser || groupId === collection?.id) return;
    setBooting(true);
    try {
      await loadGroup(currentUser, groupId);
      setSelectedId(null);
      setView('map');
      setShowGroupManager(false);
    } catch (error) {
      notify(error.message || 'Не удалось переключить группу');
      setBooting(false);
    }
  }, [currentUser, collection?.id, loadGroup, notify]);

  const handleSignOut = useCallback(async () => {
    if (isDemo) { notify('Ты в демо-режиме. Данные останутся в этом браузере.'); return; }
    await supabase.auth.signOut();
  }, [isDemo, notify]);

  const resolveAddress = useCallback(async (address) => {
    const response = await fetch(`/api/geocode?q=${encodeURIComponent(address)}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Не удалось найти адрес');
    return Array.isArray(payload.results) ? payload.results : [];
  }, []);

  const handleAddPlace = useCallback(async (form) => {
    if (!form.name.trim()) { notify('Не указано название места'); return; }
    const lat = form.lat === '' || form.lat == null ? null : Number(form.lat);
    const lng = form.lng === '' || form.lng == null ? null : Number(form.lng);
    if (!editingPlace && (lat == null || lng == null)) { notify('Сначала найди адрес или выбери точку на карте'); return; }
    if ((lat == null) !== (lng == null) || (lat != null && (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180))) {
      notify('Проверь координаты: широта от −90 до 90, долгота от −180 до 180'); return;
    }
    setBusy(true);
    try {
      const source = form.source || (form.osm_id ? 'osm' : 'manual');
      const sourceId = String(form.source_id || (form.osm_id ? `${form.osm_type || 'node'}:${form.osm_id}` : lat != null && lng != null ? `coord:${lat.toFixed(5)}:${lng.toFixed(5)}` : crypto.randomUUID()));
      const payload = {
        name: form.name.trim(), city: form.city.trim(), region: form.region.trim(),
        address: form.address.trim(), lat, lng, note: form.note.trim(),
        source, source_id: sourceId, osm_type: form.osm_type || null,
        osm_id: form.osm_id ? Number(form.osm_id) : null,
        metadata: form.metadata || {}
      };

      if (isDemo) {
        if (editingPlace) {
          setRestaurants(old => old.map(item => item.id === editingPlace.id ? { ...item, ...payload } : item));
          setSelectedId(editingPlace.id);
        } else {
          const id = crypto.randomUUID();
          const place = { id, ...payload, created_at: new Date().toISOString() };
          const nextRestaurants = [place, ...restaurants];
          const nextVisits = form.visitNow
            ? [{ id: crypto.randomUUID(), restaurant_id: id, user_id: activeUser.id, visited_on: form.visitedOn || today(), note: '', created_at: new Date().toISOString() }, ...visits]
            : visits;
          setRestaurants(nextRestaurants); setVisits(nextVisits); setSelectedId(id);
        }
      } else if (editingPlace) {
        const { error } = await supabase.from('restaurant_catalog').update(payload).eq('id', editingPlace.id);
        if (error) throw error;
        setSelectedId(editingPlace.id);
        await refreshGroup();
      } else {
        const { data: place, error: placeError } = await supabase
          .from('restaurant_catalog')
          .upsert(payload, { onConflict: 'source,source_id' })
          .select('*').single();
        if (placeError) throw placeError;

        // A place added by this user appears in every group they belong to.
        const groupIds = availableGroups.length ? availableGroups.map(group => group.id) : [collection.id];
        const links = groupIds.map(collectionId => ({
          collection_id: collectionId, restaurant_id: place.id, added_by: currentUser.id
        }));
        const { error: linkError } = await supabase.from('collection_places')
          .upsert(links, { onConflict: 'collection_id,restaurant_id', ignoreDuplicates: true });
        if (linkError) throw linkError;

        if (form.visitNow) {
          const { error: visitError } = await supabase.from('place_visits').upsert({
            restaurant_id: place.id, user_id: currentUser.id,
            visited_on: form.visitedOn || today(), note: ''
          }, { onConflict: 'restaurant_id,user_id' });
          if (visitError) throw visitError;
        }
        await refreshGroup();
        setSelectedId(place.id);
      }
      setShowAdd(false); setEditingPlace(null); setPendingPlace(EMPTY_PLACE);
      notify(editingPlace ? 'Изменения сохранены' : 'Место добавлено во все твои группы');
    } catch (err) { notify(err.message || 'Не удалось сохранить место'); }
    finally { setBusy(false); }
  }, [isDemo, restaurants, visits, activeUser, collection, currentUser, availableGroups, editingPlace, refreshGroup, notify]);

  const toggleVisit = useCallback(async (place, existingVisit, patch = null) => {
    if (!activeUser?.id) return;
    setBusy(true);
    try {
      if (isDemo) {
        if (existingVisit && !patch) setVisits(old => old.filter(v => v.id !== existingVisit.id));
        else if (existingVisit && patch) setVisits(old => old.map(v => v.id === existingVisit.id ? { ...v, ...patch } : v));
        else setVisits(old => [{ id: crypto.randomUUID(), restaurant_id: place.id, user_id: activeUser.id, visited_on: today(), note: '', created_at: new Date().toISOString() }, ...old]);
      } else {
        // A personal check-in should make this canonical restaurant available in
        // every group the current user belongs to before the shared visit is saved.
        const personalGroupLinks = availableGroups.map(group => ({
          collection_id: group.id, restaurant_id: place.id, added_by: currentUser.id
        }));
        if (personalGroupLinks.length) {
          const { error: linkError } = await supabase.from('collection_places')
            .upsert(personalGroupLinks, { onConflict: 'collection_id,restaurant_id', ignoreDuplicates: true });
          if (linkError) throw linkError;
        }
        if (existingVisit && !patch) {
          const { error } = await supabase.from('place_visits').delete().eq('id', existingVisit.id).eq('user_id', currentUser.id);
          if (error) throw error;
        } else if (existingVisit && patch) {
          const { error } = await supabase.from('place_visits').update(patch).eq('id', existingVisit.id).eq('user_id', currentUser.id);
          if (error) throw error;
        } else {
          const { error } = await supabase.from('place_visits').upsert({ restaurant_id: place.id, user_id: currentUser.id, visited_on: today(), note: '' }, { onConflict: 'restaurant_id,user_id' });
          if (error) throw error;
        }
        await refreshGroup();
      }
      if (!patch) notify(existingVisit ? 'Отметка посещения снята' : 'Отлично, ещё один мак в копилке!');
      else notify('Изменения сохранены');
    } catch (err) { notify(err.message || 'Не удалось обновить отметку'); }
    finally { setBusy(false); }
  }, [activeUser, isDemo, currentUser, availableGroups, refreshGroup, notify]);

  const deleteRestaurant = useCallback(async () => {
    if (!deletePlace) return;
    setBusy(true);
    try {
      if (isDemo) {
        setRestaurants(old => old.filter(r => r.id !== deletePlace.id));
        setVisits(old => old.filter(v => v.restaurant_id !== deletePlace.id));
      } else {
        const { error } = await supabase.from('collection_places').delete().eq('restaurant_id', deletePlace.id).eq('collection_id', collection.id);
        if (error) throw error;
        await refreshGroup();
      }
      if (selectedId === deletePlace.id) setSelectedId(null);
      setDeletePlace(null); notify('Место удалено');
    } catch (err) { notify(err.message || 'Не удалось удалить место'); }
    finally { setBusy(false); }
  }, [deletePlace, isDemo, collection, refreshGroup, selectedId, notify]);

  const handleCopyInvite = useCallback(async () => {
    try { await navigator.clipboard.writeText(collection?.invite_code || ''); notify('Код приглашения скопирован'); }
    catch { notify(`Код: ${collection?.invite_code || '—'}`); }
  }, [collection, notify]);

  const filteredRestaurants = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('ru');
    return restaurants.filter(place => {
      const placeVisits = visits.filter(v => v.restaurant_id === place.id);
      const mine = placeVisits.some(v => v.user_id === activeUser?.id);
      const friend = placeVisits.some(v => v.user_id !== activeUser?.id);
      if (filter === 'mine' && !mine) return false;
      if (filter === 'friend' && !friend) return false;
      if (filter === 'both' && !(mine && friend)) return false;
      return !q || [place.name, place.city, place.region, place.address]
        .some(value => value?.toLocaleLowerCase('ru').includes(q));
    }).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  }, [restaurants, visits, search, filter, activeUser?.id]);
  const selectedPlace = restaurants.find(place => place.id === selectedId) || null;
  const visitedCount = new Set(visits.map(v => v.restaurant_id)).size;

  const onMapPick = useCallback(place => {
    setPendingPlace(old => ({
      ...old,
      name: place.name || old.name,
      city: place.city || place.cityFallback || old.city,
      region: place.region || place.regionFallback || old.region,
      osm_type: place.osm_type || '',
      osm_id: place.osm_id || '',
      source: place.source || (place.osm_id ? 'osm' : 'manual'),
      source_id: place.source_id || (place.osm_id ? `${place.osm_type || 'node'}:${place.osm_id}` : ''),
      metadata: place.metadata || {},
      address: place.address || old.address,
      lat: String(place.lat),
      lng: String(place.lng)
    }));
    setPickMode(false); setShowAdd(true);
    notify(place.name ? 'Ресторан выбран — проверь данные и добавь его' : 'Точка выбрана на карте');
  }, [notify]);
  const startMapPick = useCallback(form => { setPendingPlace(form); setShowAdd(false); setPickMode(true); setView('map'); notify('Нажми на карте в нужном месте'); }, [notify]);

  if (booting) return <div className="loading-screen"><div className="loading-mark"><FriesMark /></div><span>Собираем вашу карту…</span></div>;
  if (isSupabaseConfigured && !session?.user && !isDemo) return <AuthScreen />;
  if (isSupabaseConfigured && session?.user && needsGroup && !isDemo) return <GroupSetup user={session.user} onCreate={createGroup} onJoin={joinGroup} onSignOut={handleSignOut} />;

  const mine = visits.filter(v => v.user_id === activeUser?.id).length;
  const togetherCount = new Set(restaurants.filter(r => new Set(visits.filter(v => v.restaurant_id === r.id).map(v => v.user_id)).size > 1).map(r => r.id)).size;

  const friendMember = members.find(member => member.user_id !== activeUser?.id);
  const mineCount = new Set(visits.filter(visit => visit.user_id === activeUser?.id).map(visit => visit.restaurant_id)).size;
  const friendCount = friendMember
    ? new Set(visits.filter(visit => visit.user_id === friendMember.user_id).map(visit => visit.restaurant_id)).size
    : 0;
  const bothCount = new Set(restaurants.filter(place => {
    const ids = new Set(visits.filter(visit => visit.restaurant_id === place.id).map(visit => visit.user_id));
    return ids.has(activeUser?.id) && friendMember && ids.has(friendMember.user_id);
  }).map(place => place.id)).size;

  return <div className={cx('app-shell redesigned-app', pickMode && 'is-picking')}>
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark"><FriesMark small /></div>
        <div className="brand-name">НАШИ <b>МАКИ</b><small>ВАША КАРТА ВМЕСТЕ</small></div>
      </div>
      <div className="topbar-center">
        <button className="collection-pill" onClick={() => isDemo ? notify('Группы доступны после подключения аккаунта') : setShowGroupManager(true)} title="Переключить группу">
          <span className="collection-live" />{collection?.name || 'Наши Маки'}<ChevronDown size={14} />
        </button>
        <div className="pair-avatars">
          <span className="pair-avatar mine">{(activeMember?.display_name || 'Я').slice(0, 1).toUpperCase()}</span>
          {friendMember
            ? <span className="pair-avatar friend">{(friendMember.display_name || 'Д').slice(0, 1).toUpperCase()}</span>
            : <span className="pair-avatar waiting">+</span>}
        </div>
      </div>
      <div className="topbar-actions">
        <button className="button secondary invite-top" onClick={() => setShowShare(true)}><Share2 size={15} /><span>Пригласить друга</span></button>
        <button className="avatar account-avatar" title="Выйти из аккаунта" onClick={handleSignOut}><LogOut size={15} /></button>
      </div>
    </header>

    <main className="main-grid">
      <aside className="sidebar">
        <div className="sidebar-head">
          <div><div className="eyebrow">ВАША ПАРА</div><h1>Маки на карте <span>{restaurants.length}</span></h1></div>
          <button className="add-round" onClick={() => { setEditingPlace(null); setPendingPlace(EMPTY_PLACE); setShowAdd(true); }} title="Добавить мак"><Plus size={20} /></button>
        </div>

        <div className="pair-panel">
          <div className="pair-person you">
            <span className="pair-person-avatar">{(activeMember?.display_name || 'Я').slice(0, 1).toUpperCase()}</span>
            <span className="pair-person-copy"><b>{activeMember?.display_name || 'Ты'}</b><small>{mineCount} {mineCount === 1 ? 'мак' : 'маков'}</small></span>
            <span className="pair-status-dot mine" />
          </div>
          <div className="pair-panel-divider" />
          {friendMember ? <div className="pair-person">
            <span className="pair-person-avatar friend">{(friendMember.display_name || 'Друг').slice(0, 1).toUpperCase()}</span>
            <span className="pair-person-copy"><b>{friendMember.display_name || 'Друг'}</b><small>{friendCount} {friendCount === 1 ? 'мак' : 'маков'}</small></span>
            <span className="pair-status-dot friend" />
          </div> : <button className="pair-invite-empty" onClick={() => setShowShare(true)}>
            <span className="pair-person-avatar waiting">+</span><span><b>Пригласить друга</b><small>В группе пока только ты</small></span><ChevronRight size={16} />
          </button>}
        </div>

        <div className="map-filter-row">
          <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>Все <span>{restaurants.length}</span></button>
          <button className={filter === 'mine' ? 'active mine-filter' : ''} onClick={() => setFilter(filter === 'mine' ? 'all' : 'mine')}><i className="filter-dot mine" />Мои</button>
          <button className={filter === 'friend' ? 'active friend-filter' : ''} onClick={() => setFilter(filter === 'friend' ? 'all' : 'friend')}><i className="filter-dot friend" />Друга</button>
          <button className={filter === 'both' ? 'active both-filter' : ''} onClick={() => setFilter(filter === 'both' ? 'all' : 'both')}><i className="filter-dot both" />Общие</button>
        </div>

        <div className="search-box"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Поиск по адресу…" /><button type="button" onClick={() => setSearch('')} aria-label="Очистить поиск" style={{display: search ? 'grid' : 'none'}}>×</button></div>

        <div className="list-label"><span>РЕСТОРАНЫ</span><span>{filteredRestaurants.length}</span></div>
        <div className="restaurant-list">
          {filteredRestaurants.length ? filteredRestaurants.map(place =>
            <RestaurantRow key={place.id} place={place} visits={visits} members={members}
              currentUserId={activeUser?.id} active={place.id === selectedId}
              onClick={() => setSelectedId(place.id)} />
          ) : <div className="empty-list">
            <div className="empty-list-icon"><MapPin size={20} /></div>
            <b>{restaurants.length ? 'Ничего не найдено' : 'Здесь пока пусто'}</b>
            <p>{restaurants.length ? 'Попробуй другой фильтр или адрес.' : 'Добавь первый ресторан — и он появится на общей карте.'}</p>
            {!restaurants.length && <button className="button primary compact" onClick={() => { setEditingPlace(null); setPendingPlace(EMPTY_PLACE); setShowAdd(true); }}><Plus size={14} /> Добавить мак</button>}
          </div>}
        </div>
        <div className="sidebar-footnote"><span className="footnote-icon"><Layers3 size={14} /></span>Твои личные отметки автоматически синхронизируются между всеми твоими группами.</div>
      </aside>

      <section className="workspace">
        <div className="map-view">
          <MapView restaurants={restaurants} visits={visits} members={members}
            currentUserId={activeUser?.id} selectedId={selectedId} onSelect={setSelectedId}
            pickMode={pickMode} onPick={onMapPick} />
          <div className="map-title-card">
            <div className="map-title-icon"><MapPin size={17} /></div>
            <div><b>{collection?.name || 'Наша карта'}</b><span>{bothCount ? `${bothCount} общих мест` : 'Отмечайте места, где вы были'}</span></div>
          </div>
          {!pickMode && <div className="map-floating-actions">
            <button className="button primary" onClick={() => { setEditingPlace(null); setPendingPlace(EMPTY_PLACE); setShowAdd(true); }}><Plus size={16} /> Добавить мак</button>
          </div>}
          {selectedPlace && !pickMode && <div className="detail-overlay">
            <PlaceDetails place={selectedPlace} visits={visits} members={members} currentUser={activeUser}
              onToggleVisit={toggleVisit} onClose={() => setSelectedId(null)} onDelete={setDeletePlace}
              busy={busy} onEdit={() => {
                setPendingPlace({ ...EMPTY_PLACE, ...selectedPlace, lat: selectedPlace.lat ?? '', lng: selectedPlace.lng ?? '', visitNow: false });
                setEditingPlace(selectedPlace); setShowAdd(true);
              }} />
          </div>}
          {pickMode && <div className="pick-cancel"><span>Выбор места на карте</span><button onClick={() => setPickMode(false)}>Отмена <X size={14} /></button></div>}
        </div>
      </section>
    </main>

    {showAdd && <PlaceForm initial={pendingPlace} busy={busy} onClose={() => { setShowAdd(false); setEditingPlace(null); }}
      onPick={startMapPick} onResolveAddress={resolveAddress} onSave={handleAddPlace} />}
    {showGroupManager && <GroupManager groups={availableGroups} current={collection}
      displayName={activeMember?.display_name || currentUser?.email?.split('@')[0] || 'Участник'}
      onSwitch={switchGroup} onCreate={createGroup} onJoin={joinGroup} onClose={() => setShowGroupManager(false)} />}
    {showShare && <ShareModal collection={collection} members={members} isDemo={isDemo}
      onClose={() => setShowShare(false)} onCopy={handleCopyInvite} />}
    {deletePlace && <ConfirmDelete place={deletePlace} onCancel={() => setDeletePlace(null)} onConfirm={deleteRestaurant} busy={busy} />}
    {isDemo && <div className="demo-switcher"><span>Предпросмотр:</span><button className={demoActiveUser === 'demo-me' ? 'active' : ''} onClick={() => setDemoActiveUser('demo-me')}>Я</button><button className={demoActiveUser === 'demo-friend' ? 'active' : ''} onClick={() => setDemoActiveUser('demo-friend')}>Друг</button></div>}
    {notice && <div className="toast"><CheckCheck size={16} /> {notice}</div>}
  </div>;

}

export default App;
