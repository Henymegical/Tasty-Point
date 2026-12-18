import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowDownRight, ArrowLeft, ArrowRight, BadgeCheck, CalendarDays, Check,
  CheckCheck, ChevronDown, ChevronRight, CircleHelp, Coffee, Compass, Copy, ExternalLink,
  Filter, Flame, Heart, Info, Layers3, LogIn, LogOut, Map as MapIcon, MapPin, Menu,
  MoreHorizontal, Plus, Search, Settings2, Share2, ShieldCheck, SlidersHorizontal,
  Sparkles, Store, Trash2, TrendingUp, User, UserRound, Users, X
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
        <p className="muted">{isSignup ? 'Создай аккаунт, а потом пригласи друга в общую коллекцию.' : 'Войдите, чтобы продолжить отмечать ваши места.'}</p>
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
      <p className="muted">Создай коллекцию и отправь другу код приглашения — или присоединись к уже существующей.</p>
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

  return <Modal title="Твои группы" subtitle="У каждого сообщества своя компания, а твои посещения общие." onClose={onClose} wide>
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

function PlaceForm({ initial, onSave, onClose, onPick, busy }) {
  const [form, setForm] = useState(initial || EMPTY_PLACE);
  const set = (key, value) => setForm(old => ({ ...old, [key]: value }));
  async function submit(event) { event.preventDefault(); await onSave(form); }
  return <Modal title="Добавить мак" subtitle="Добавьте место, чтобы оно появилось в вашей общей карте." onClose={onClose}>
    <form className="place-form" onSubmit={submit}>
      <label>Название заведения<input value={form.name} onChange={e => set('name', e.target.value)} required maxLength={90} placeholder="Вкусно — и точка" /></label>
      <div className="form-grid-2">
        <label>Город<input value={form.city} onChange={e => set('city', e.target.value)} required placeholder="Москва" /></label>
        <label>Регион<input value={form.region} onChange={e => set('region', e.target.value)} placeholder="Московская область" /></label>
      </div>
      <label>Адрес<input value={form.address} onChange={e => set('address', e.target.value)} placeholder="Улица, дом или ТЦ" /></label>
      <div className="map-pick-box">
        <div className="map-pick-copy"><MapPin size={17} /><span><b>Точка на карте</b><small>{form.lat && form.lng ? `${form.lat}, ${form.lng}` : 'Координаты не указаны'}</small></span></div>
        <button className="button secondary compact" type="button" onClick={() => onPick(form)}>Выбрать на карте</button>
      </div>
      <div className="form-grid-2">
        <label>Широта<input type="number" step="any" value={form.lat} onChange={e => set('lat', e.target.value)} placeholder="55.7558" /></label>
        <label>Долгота<input type="number" step="any" value={form.lng} onChange={e => set('lng', e.target.value)} placeholder="37.6173" /></label>
      </div>
      <label>Заметка <span className="optional">необязательно</span><textarea rows="2" value={form.note} onChange={e => set('note', e.target.value)} placeholder="Например, остановились по пути в Питер…" /></label>
      <div className="form-check-line"><label className="checkbox-label"><input type="checkbox" checked={form.visitNow} onChange={e => set('visitNow', e.target.checked)} /><span className="fake-check"><Check size={12} /></span><span><b>Отметить посещение сразу</b><small>Записать, что ты уже был здесь</small></span></label></div>
      {form.visitNow && <label>Дата посещения<input type="date" value={form.visitedOn} max={today()} onChange={e => set('visitedOn', e.target.value)} required /></label>}
      <div className="modal-actions"><button className="button ghost" type="button" onClick={onClose}>Отмена</button><button className="button primary" disabled={busy}>{busy ? 'Сохраняю…' : 'Добавить место'} <Plus size={16} /></button></div>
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
          <div className={cx('avatar', index === 1 && 'avatar-alt')}>{(member.display_name || '?').slice(0, 1).toUpperCase()}</div>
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

function RestaurantRow({ place, visits, members, active, onClick }) {
  const placeVisits = visits.filter(v => v.restaurant_id === place.id);
  const unique = new Set(placeVisits.map(v => v.user_id)).size;
  return <button className={cx('restaurant-row', active && 'active')} onClick={onClick}>
    <div className={cx('place-thumb', unique > 1 ? 'both' : unique ? 'visited' : 'not-visited')}><Store size={17} /></div>
    <div className="restaurant-main"><b>{place.name}</b><span>{[place.city, place.address].filter(Boolean).join(' · ') || 'Адрес не указан'}</span><div className="restaurant-row-meta">{unique > 1 ? 'Были оба' : unique ? 'Посещено' : 'Ещё не были'}{place.lat == null && <i> · без метки</i>}</div></div>
    <div className="row-avatars">{members.map((m, i) => <span key={m.user_id} className={cx('mini-avatar', i === 1 && 'alt', placeVisits.some(v => v.user_id === m.user_id) && 'checked')}>{placeVisits.some(v => v.user_id === m.user_id) ? <Check size={10} /> : (m.display_name || '?').slice(0, 1)}</span>)}</div>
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
  return <Modal title="Ваша группа" subtitle="Пригласи людей, с которыми хочешь вести общую карту." onClose={onClose}>
    <div className="share-preview"><div className="share-avatars">{members.slice(0, 4).map((m, i) => <span className={cx('avatar', i === 1 && 'avatar-alt')} key={m.user_id}>{(m.display_name || '?').slice(0, 1).toUpperCase()}</span>)}</div><div><b>{collection?.name || 'Наши Маки'}</b><small>{members.length} {members.length === 1 ? 'участник' : 'участника'}</small></div><BadgeCheck size={18} /></div>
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
    if (placeIds.length) {
      const { data, error } = await supabase.from('place_visits').select('*').in('restaurant_id', placeIds);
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

  const handleAddPlace = useCallback(async (form) => {
    if (!form.name.trim() || !form.city.trim()) { notify('Укажи название и город'); return; }
    const lat = form.lat === '' || form.lat == null ? null : Number(form.lat);
    const lng = form.lng === '' || form.lng == null ? null : Number(form.lng);
    if ((lat == null) !== (lng == null) || (lat != null && (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180))) {
      notify('Проверь координаты: широта от −90 до 90, долгота от −180 до 180'); return;
    }
    setBusy(true);
    try {
      const source = form.source || (form.osm_id ? 'osm' : 'manual');
      const sourceId = String(form.source_id || (form.osm_id ? `${form.osm_type || 'node'}:${form.osm_id}` : crypto.randomUUID()));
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
    const q = search.trim().toLowerCase();
    return restaurants.filter(place => {
      const placeVisits = visits.filter(v => v.restaurant_id === place.id);
      const visited = placeVisits.length > 0;
      if (filter === 'visited' && !visited) return false;
      if (filter === 'unvisited' && visited) return false;
      if (filter === 'together' && new Set(placeVisits.map(v => v.user_id)).size < 2) return false;
      return !q || [place.name, place.city, place.region, place.address].some(s => s?.toLowerCase().includes(q));
    }).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  }, [restaurants, visits, search, filter]);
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

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><div className="brand-mark"><FriesMark small /></div><div className="brand-name">НАШИ <b>МАКИ</b><small>КАРТА ВАШИХ ПОСЕЩЕНИЙ</small></div></div>
      <div className="topbar-center"><button className="collection-pill" onClick={() => isDemo ? notify('Группы доступны после подключения аккаунта') : setShowGroupManager(true)} title="Переключить группу"><span className="collection-live" />{collection?.name || 'Наши Маки'}<ChevronDown size={14} /></button><span className="topbar-separator" /><div className="topbar-members">{members.slice(0, 2).map((m, i) => <span key={m.user_id} className={cx('mini-avatar', i === 1 && 'alt')}>{(m.display_name || '?').slice(0, 1).toUpperCase()}</span>)}<span>{members.length}</span></div></div>
      <div className="topbar-actions">
        {isDemo && <span className="demo-badge"><span /> ДЕМО-РЕЖИМ</span>}
        <button className="button secondary invite-top" onClick={() => setShowShare(true)}><Share2 size={15} /> Пригласить друга</button>
        <button className="avatar account-avatar" title={activeMember?.display_name || 'Профиль'} onClick={() => isDemo ? setDemoActiveUser(old => old === 'demo-me' ? 'demo-friend' : 'demo-me') : handleSignOut()}>{(activeMember?.display_name || 'Я').slice(0, 1).toUpperCase()}</button>
      </div>
    </header>

    <main className="main-grid">
      <aside className="sidebar">
        <div className="sidebar-head"><div><div className="eyebrow">ВАША КОЛЛЕКЦИЯ</div><h1>Места на карте <span>{restaurants.length}</span></h1></div><button className="add-round" onClick={() => { setEditingPlace(null); setPendingPlace(EMPTY_PLACE); setShowAdd(true); }} title="Добавить мак"><Plus size={20} /></button></div>
        <div className="quick-stats"><div><span className="quick-icon orange"><Store size={14} /></span><b>{visitedCount}</b><small>посещено</small></div><div><span className="quick-icon green"><Users size={14} /></span><b>{togetherCount}</b><small>вместе</small></div><div><span className="quick-icon muted-icon"><MapPin size={14} /></span><b>{restaurants.length}</b><small>в базе</small></div></div>
        <div className="search-box"><Search size={16} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Найти город или ресторан…" /><kbd>⌘ K</kbd></div>
        <div className="filter-strip">
          <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>Все <span>{restaurants.length}</span></button>
          <button className={filter === 'visited' ? 'active' : ''} onClick={() => setFilter('visited')}>Посещённые</button>
          <button className={filter === 'unvisited' ? 'active' : ''} onClick={() => setFilter('unvisited')}>Не были</button>
          <button className={filter === 'together' ? 'active' : ''} onClick={() => setFilter('together')} title="Места, где были оба"><Heart size={13} /></button>
        </div>
        <div className="list-label"><span>{search || filter !== 'all' ? 'РЕЗУЛЬТАТЫ' : 'ВАШИ ТОЧКИ'}</span><span>{filteredRestaurants.length} мест</span></div>
        <div className="restaurant-list">
          {filteredRestaurants.length ? filteredRestaurants.map(place => <RestaurantRow key={place.id} place={place} visits={visits} members={members} active={place.id === selectedId} onClick={() => { setSelectedId(place.id); setView('map'); }} />) : <div className="empty-list"><div className="empty-list-icon"><MapPin size={20} /></div><b>{restaurants.length ? 'Ничего не найдено' : 'Карта пока чистая'}</b><p>{restaurants.length ? 'Попробуй изменить поиск или фильтр.' : 'Добавьте первый ресторан, где вы были. Он станет началом вашей коллекции.'}</p>{!restaurants.length && <button className="button secondary compact" onClick={() => setShowAdd(true)}><Plus size={14} /> Добавить первое место</button>}</div>}
        </div>
        <div className="sidebar-footer"><div className="sidebar-footer-icon"><Sparkles size={15} /></div><div><b>Каждый мак — история</b><span>Собирайте воспоминания, а не только точки.</span></div></div>
      </aside>

      <section className="workspace">
        <div className="mobile-tabs"><button className={view === 'map' ? 'active' : ''} onClick={() => setView('map')}><MapIcon size={16} /> Карта</button><button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}><Layers3 size={16} /> Список</button><button className={view === 'stats' ? 'active' : ''} onClick={() => setView('stats')}><Activity size={16} /> Статистика</button></div>
        {view === 'map' && <div className="map-view">
          <MapView restaurants={restaurants} visits={visits} members={members} selectedId={selectedId} onSelect={setSelectedId} pickMode={pickMode} onPick={onMapPick} />
          <div className="map-title-card"><div className="map-title-icon"><MapPin size={17} /></div><div><b>Россия — ваша игровая площадка</b><span>{restaurants.length ? `${visitedCount} из ${restaurants.length} добавленных точек уже отмечено` : 'Добавляйте места и собирайте свою карту'}</span></div></div>
          <div className="map-floating-actions"><button className="button primary" onClick={() => { setPendingPlace(EMPTY_PLACE); setShowAdd(true); }}><Plus size={16} /> Добавить мак</button><a className="button glass" href="https://vkusnoitochka.ru/restaurants" target="_blank" rel="noreferrer"><Store size={15} /> Официальная карта <ExternalLink size={13} /></a></div>
          {selectedPlace && <div className="detail-overlay"><PlaceDetails place={selectedPlace} visits={visits} members={members} currentUser={activeUser} onToggleVisit={toggleVisit} onClose={() => setSelectedId(null)} onDelete={setDeletePlace} busy={busy} onEdit={() => { setPendingPlace({ ...EMPTY_PLACE, ...selectedPlace, lat: selectedPlace.lat ?? '', lng: selectedPlace.lng ?? '', visitNow: false }); setEditingPlace(selectedPlace); setShowAdd(true); }} /></div>}
          {pickMode && <div className="pick-cancel"><span>Режим выбора точки</span><button onClick={() => setPickMode(false)}>Отмена <X size={14} /></button></div>}
        </div>}
        {view === 'list' && <div className="list-page"><div className="section-heading"><div><div className="eyebrow">ВСЕ ВАШИ ОТМЕТКИ</div><h2>Список мест</h2><p>Все рестораны, которые вы добавили в общую коллекцию.</p></div><button className="button primary" onClick={() => setShowAdd(true)}><Plus size={16} /> Добавить</button></div><div className="list-page-controls"><div className="search-box"><Search size={16} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Поиск по местам…" /></div><select value={filter} onChange={e => setFilter(e.target.value)}><option value="all">Все места</option><option value="visited">Посещённые</option><option value="unvisited">Не посещённые</option><option value="together">Где были оба</option></select></div><div className="list-page-grid">{filteredRestaurants.length ? filteredRestaurants.map(place => <button key={place.id} className="list-card" onClick={() => { setSelectedId(place.id); setView('map'); }}><div className="list-card-top"><div className="place-thumb visited"><Store size={18} /></div><span className="list-card-arrow"><ArrowDownRight size={16} /></span></div><b>{place.name}</b><small>{[place.city, place.address].filter(Boolean).join(', ') || 'Адрес не указан'}</small><div className="list-card-foot"><span>{visits.some(v => v.restaurant_id === place.id) ? 'Посещено' : 'Ещё не были'}</span><div className="row-avatars">{members.map((m, i) => <span key={m.user_id} className={cx('mini-avatar', i === 1 && 'alt', visits.some(v => v.restaurant_id === place.id && v.user_id === m.user_id) && 'checked')}>{visits.some(v => v.restaurant_id === place.id && v.user_id === m.user_id) ? <Check size={10} /> : (m.display_name || '?').slice(0, 1)}</span>)}</div></div></button>) : <div className="empty-list wide-empty"><b>Пока нет мест</b><p>Добавьте ресторан, чтобы начать коллекцию.</p></div>}</div></div>}
        {view === 'stats' && <StatsView restaurants={restaurants} visits={visits} members={members} currentUser={activeUser} />}
      </section>
    </main>

    <footer className="bottom-status"><span><span className="status-dot" /> {isDemo ? 'Локальное сохранение включено' : 'Синхронизация включена'}</span><span>{isDemo ? 'Только этот браузер' : 'Общая облачная коллекция'}</span><button onClick={() => setShowShare(true)}><Users size={13} /> Участники</button></footer>

    {showAdd && <PlaceForm initial={pendingPlace} busy={busy} onClose={() => { setShowAdd(false); setEditingPlace(null); }} onPick={startMapPick} onSave={handleAddPlace} />}
    {showGroupManager && <GroupManager groups={availableGroups} current={collection} displayName={activeMember?.display_name || currentUser?.email?.split('@')[0] || 'Участник'} onSwitch={switchGroup} onCreate={createGroup} onJoin={joinGroup} onClose={() => setShowGroupManager(false)} />}
    {showShare && <ShareModal collection={collection} members={members} isDemo={isDemo} onClose={() => setShowShare(false)} onCopy={handleCopyInvite} />}
    {deletePlace && <ConfirmDelete place={deletePlace} onCancel={() => setDeletePlace(null)} onConfirm={deleteRestaurant} busy={busy} />}
    {isDemo && <div className="demo-switcher"><span>Предпросмотр:</span><button className={demoActiveUser === 'demo-me' ? 'active' : ''} onClick={() => setDemoActiveUser('demo-me')}>Я</button><button className={demoActiveUser === 'demo-friend' ? 'active' : ''} onClick={() => setDemoActiveUser('demo-friend')}>Друг</button></div>}
    {notice && <div className="toast"><CheckCheck size={16} /> {notice}</div>}
  </div>;
}

export default App;
