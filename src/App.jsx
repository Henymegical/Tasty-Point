import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowDownRight, ArrowLeft, ArrowRight, BadgeCheck, CalendarDays, Check,
  CheckCheck, ChevronDown, ChevronRight, CircleHelp, Coffee, Compass, Copy, ExternalLink, Star,
  Filter, Flame, Heart, Info, Layers3, LogIn, LogOut, Map as MapIcon, MapPin, Menu,
  MoreHorizontal, Plus, Search, Settings2, Share2, ShieldCheck, SlidersHorizontal, Pencil,
  Sparkles, Store, Trash2, TrendingUp, User, UserRound, Users, X, LoaderCircle
} from 'lucide-react';
import MapView from './components/MapView.jsx';
import {
  DEMO_STORAGE_KEY, formatDate, getOsmUrl, isSupabaseConfigured, readDemoState,
  saveDemoState, supabase
} from './lib.js';

const today = () => new Date().toISOString().slice(0, 10);
const EMPTY_PLACE = { name: 'Мак', customName: 'Мак', city: '', region: '', address: '', lat: '', lng: '', visitNow: true, visitedOn: today(), note: '' };

function cx(...values) { return values.filter(Boolean).join(' '); }

function brandPlaceName(name) {
  if (!name || /вкусно\s*(?:[—–-]\s*)?и\s*точка/i.test(name)) return 'Мака';
  return name;
}

const RATING_CATEGORIES = [
  { key: 'room', label: 'Помещение' },
  { key: 'location', label: 'Место' },
  { key: 'food', label: 'Пища' },
  { key: 'vibe', label: 'Вайб' }
];

function emptyRatingDraft() {
  return Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, 0]));
}

function getRatingAverage(rating) {
  if (!rating) return null;
  const values = RATING_CATEGORIES.map(category => Number(rating[category.key]))
    .filter(value => Number.isFinite(value) && value >= 1 && value <= 5);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function getGroupRatingSummary(ratingRows) {
  const values = ratingRows.map(getRatingAverage).filter(value => value !== null);
  return {
    average: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
    count: values.length
  };
}

function getListRatingAverage(ratingRows, mode, currentUserId, friendUserId) {
  if (mode === 'mine') {
    return getRatingAverage(ratingRows.find(rating => rating.user_id === currentUserId));
  }
  if (mode === 'friend') {
    return getRatingAverage(ratingRows.find(rating => rating.user_id === friendUserId));
  }
  return getGroupRatingSummary(ratingRows).average;
}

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
      <div className="auth-logo"><FriesMark /><span>Мака за строчество</span></div>
      <div className="auth-copy">
        <div className="eyebrow"><span className="eyebrow-dot" /> ВАША ОБЩАЯ КАРТА ПРИКЛЮЧЕНИЙ</div>
        <h1>Сколько маков<br /><em>мы уже собрали?</em></h1>
        <p>Одна карта для вас двоих. Сохраняйте любимые места и впечатления о поездках.</p>
      </div>
      <div className="auth-stamp"><span>2 FRIENDS</span><strong>∞</strong><span>MEMORIES</span></div>
      <div className="auth-bottom"><span>Сделано для двоих</span><span>•</span><span>Синхронизация между устройствами</span></div>
    </div>
    <div className="auth-form-side">
      <div className="auth-form-wrap">
        <div className="mobile-auth-logo"><FriesMark /><b>Мака за строчество</b></div>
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
  return <div className={cx('fries-mark mzs-mark', small && 'small')} aria-label="МЗС"><span className="mzs-letters">МЗС</span><i /></div>;
}

function GroupSetup({ user, onCreate, onJoin, onSignOut }) {
  const [tab, setTab] = useState('create');
  const [name, setName] = useState('МЗС');
  const [displayName, setDisplayName] = useState(user?.email?.split('@')[0] || 'Я');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  async function run() {
    setBusy(true); setError(''); setInfo('');
    try {
      if (tab === 'create') await onCreate(name.trim() || 'МЗС', displayName.trim() || 'Я');
      else await onJoin(code.trim().toUpperCase(), displayName.trim() || 'Друг');
    } catch (err) { setError(err.message || 'Не получилось выполнить действие.'); }
    finally { setBusy(false); }
  }

  return <div className="setup-screen">
    <div className="setup-card">
      <div className="setup-brand"><FriesMark /><span>Мака за строчество</span></div>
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
  const [form, setForm] = useState(initial ? { ...EMPTY_PLACE, ...initial, customName: initial.customName || initial.custom_name || 'Мак' } : EMPTY_PLACE);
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
      <div className="place-form-brand"><FriesMark small /><div><b>Добавляем мак</b><small>Название и адрес в вашей группе</small></div></div>

      <label className="place-custom-name-field">Название мака в этой группе
        <input type="text" value={form.customName || 'Мак'} onChange={event => set('customName', event.target.value)} maxLength={40} placeholder="Например, Мак на Невском" />
        <small>В остальных группах он останется под названием «Мак» — там его можно назвать отдельно.</small>
      </label>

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
          <span><b>Я здесь уже был</b><small>Добавить моё посещение и впечатления</small></span>
        </label>
      </div>
      {form.visitNow && <div className="visit-form-fields">
        <label>Дата посещения
          <input type="date" value={form.visitedOn || today()} max={today()} onChange={event => set('visitedOn', event.target.value)} />
        </label>
        <label>Впечатления
          <textarea rows="3" value={form.note || ''} onChange={event => set('note', event.target.value)}
            placeholder="Что запомнилось? Что брали? Как вам это место?" />
        </label>
        <p>Эти данные будут видны тебе и участнику этой группы.</p>
      </div>}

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

function PlaceDetails({
  place, visits, ratings, ratingSchemaReady, members, currentUser,
  onToggleVisit, onSaveRating, onClose, onDelete, onRename, busy, onEdit
}) {
  const placeVisits = visits.filter(visit => visit.restaurant_id === place.id);
  const placeRatings = ratings.filter(rating => rating.restaurant_id === place.id);
  const myVisit = placeVisits.find(visit => visit.user_id === currentUser?.id);
  const friend = members.find(member => member.user_id !== currentUser?.id);
  const friendVisit = friend ? placeVisits.find(visit => visit.user_id === friend.user_id) : null;
  const myRating = placeRatings.find(rating => rating.user_id === currentUser?.id);
  const friendRating = friend ? placeRatings.find(rating => rating.user_id === friend.user_id) : null;
  const groupRating = getGroupRatingSummary(placeRatings);
  const [editingMyVisit, setEditingMyVisit] = useState(false);
  const [editNote, setEditNote] = useState(myVisit?.note || '');
  const [editDate, setEditDate] = useState(myVisit?.visited_on || today());
  const [showOptions, setShowOptions] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(place.custom_name || 'Мак');
  const [editingMyRating, setEditingMyRating] = useState(false);
  const [ratingDraft, setRatingDraft] = useState(() => ({
    ...emptyRatingDraft(),
    ...Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, Number(myRating?.[category.key]) || 0]))
  }));
  const osmUrl = getOsmUrl(place);

  useEffect(() => {
    setNameDraft(place.custom_name || 'Мак');
    setEditingName(false);
    setEditingMyRating(false);
    setRatingDraft({
      ...emptyRatingDraft(),
      ...Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, Number(myRating?.[category.key]) || 0]))
    });
  }, [place.id, place.custom_name, myRating?.updated_at, myRating?.room, myRating?.location, myRating?.food, myRating?.vibe]);

  useEffect(() => {
    setEditNote(myVisit?.note || '');
    setEditDate(myVisit?.visited_on || today());
    setEditingMyVisit(false);
  }, [place.id, myVisit?.id, myVisit?.note, myVisit?.visited_on]);

  async function savePlaceName(event) {
    event.preventDefault();
    const saved = await onRename(place, nameDraft);
    if (saved) setEditingName(false);
  }

  async function saveMyRating(event) {
    event.preventDefault();
    const complete = RATING_CATEGORIES.every(category => ratingDraft[category.key] >= 1 && ratingDraft[category.key] <= 5);
    if (!complete) return;
    const saved = await onSaveRating(place, ratingDraft);
    if (saved) setEditingMyRating(false);
  }

  const ratingPersonCard = (member, rating, isMe) => {
    const average = getRatingAverage(rating);
    return (
      <div className={cx('rating-person-card', isMe ? 'mine' : 'friend')}>
        <div className="rating-person-head">
          <div className={cx('avatar', isMe ? 'avatar-mine' : 'avatar-friend')}>
            {(member?.display_name || (isMe ? 'Я' : 'Друг')).slice(0, 1).toUpperCase()}
          </div>
          <div className="rating-person-title">
            <b>{member?.display_name || (isMe ? 'Ты' : 'Друг')}{isMe ? <i>это ты</i> : null}</b>
            <small>{average !== null ? 'Личная оценка' : 'Ещё не оценивал'}</small>
          </div>
          <strong className="rating-person-average">{average !== null ? average.toFixed(1) : '—'}</strong>
          {isMe && !editingMyRating && <button
            className="rating-edit-button"
            type="button"
            title={rating ? 'Изменить мою оценку' : 'Поставить оценку'}
            onClick={() => {
              setRatingDraft({
                ...emptyRatingDraft(),
                ...Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, Number(myRating?.[category.key]) || 0]))
              });
              setEditingMyRating(true);
            }}
          ><Pencil size={13}/></button>}
        </div>

        {rating && !editingMyRating && <div className="rating-criteria-values">
          {RATING_CATEGORIES.map(category => <span key={category.key}>
            <small>{category.label}</small><b>{rating[category.key]}/5</b>
          </span>)}
        </div>}
        {!rating && !editingMyRating && <p className="rating-not-set">Оценка пока не добавлена</p>}

        {isMe && editingMyRating && <form className="rating-editor" onSubmit={saveMyRating}>
          {RATING_CATEGORIES.map(category => (
            <div className="rating-editor-row" key={category.key}>
              <span>{category.label}</span>
              <div className="rating-score-buttons" role="group" aria-label={category.label}>
                {[1, 2, 3, 4, 5].map(score => (
                  <button
                    key={score}
                    type="button"
                    className={ratingDraft[category.key] >= score ? 'selected' : ''}
                    aria-label={score + ' из 5'}
                    aria-pressed={ratingDraft[category.key] === score}
                    title={score + ' из 5'}
                    onClick={() => setRatingDraft(old => ({ ...old, [category.key]: score }))}
                  ><Star size={16} fill={ratingDraft[category.key] >= score ? 'currentColor' : 'none'}/></button>
                ))}
              </div>
            </div>
          ))}
          <div className="rating-editor-actions">
            <button type="button" className="button ghost compact" onClick={() => {
              setRatingDraft({
                ...emptyRatingDraft(),
                ...Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, Number(myRating?.[category.key]) || 0]))
              });
              setEditingMyRating(false);
            }}>Отмена</button>
            <button type="submit" className="button primary compact" disabled={busy || !RATING_CATEGORIES.every(category => ratingDraft[category.key] >= 1 && ratingDraft[category.key] <= 5)}>Сохранить оценку</button>
          </div>
        </form>}
      </div>
    );
  };

  const personCard = (member, visit, isMe) => (
    <div className={cx('visit-person-card', isMe ? 'mine' : 'friend')}>
      <div className="visit-person-head">
        <div className={cx('avatar', isMe ? 'avatar-mine' : 'avatar-friend')}>
          {(member?.display_name || (isMe ? 'Я' : 'Друг')).slice(0, 1).toUpperCase()}
        </div>
        <div className="visit-person-info">
          <b>{member?.display_name || (isMe ? 'Ты' : 'Друг')}{isMe ? <i>это ты</i> : null}</b>
          <small>{visit ? `Был ${formatDate(visit.visited_on)}` : 'Пока не посещал'}</small>
        </div>
        {isMe && visit && !editingMyVisit && <button className="visit-edit-button" type="button" title="Изменить мои впечатления" onClick={() => setEditingMyVisit(true)}><Pencil size={15}/></button>}
        {isMe && !visit && <button className="visit-toggle" type="button" disabled={busy} onClick={() => onToggleVisit(place, null)}><Plus size={14}/> Отметить</button>}
      </div>
      {visit && !editingMyVisit && (
        <div className="visit-person-note">{visit.note?.trim() || <span className="visit-no-note">Впечатления пока не добавлены</span>}</div>
      )}
      {isMe && visit && editingMyVisit && (
        <div className="visit-edit-form">
          <label>Дата посещения<input type="date" max={today()} value={editDate} onChange={event => setEditDate(event.target.value)} /></label>
          <label>Впечатления<textarea rows="3" value={editNote} onChange={event => setEditNote(event.target.value)} placeholder="Что запомнилось?" /></label>
          <div className="visit-edit-actions">
            <button type="button" className="button ghost compact" onClick={() => { setEditingMyVisit(false); setEditNote(myVisit.note || ''); setEditDate(myVisit.visited_on || today()); }}>Отмена</button>
            <button type="button" className="button primary compact" disabled={busy} onClick={() => onToggleVisit(place, myVisit, { visited_on: editDate, note: editNote })}>Сохранить</button>
          </div>
        </div>
      )}
    </div>
  );

  return <div className="place-detail">
    <div className="detail-topline">
      <span className="detail-tag"><Store size={13}/> МАК НА КАРТЕ</span>
      <div className="detail-actions">
        <button className="icon-button" title="Дополнительно" onClick={() => setShowOptions(!showOptions)}><MoreHorizontal size={17}/></button>
        <button className="icon-button" title="Закрыть" onClick={onClose}><X size={18}/></button>
      </div>
    </div>
    {showOptions && <div className="detail-menu">
      <button onClick={() => { setShowOptions(false); onEdit(); }}><SlidersHorizontal size={14}/> Изменить адрес</button>
      <button onClick={() => { setShowOptions(false); onDelete(place); }}><Trash2 size={14}/> Убрать из группы</button>
    </div>}
    <div className="detail-title-row">
      <h3>{place.custom_name || 'Мак'}</h3>
      {!editingName && <button className="detail-rename-button" type="button" title="Переименовать мак" onClick={() => setEditingName(true)}><Pencil size={14} /></button>}
    </div>
    {editingName && <form className="place-name-edit" onSubmit={savePlaceName}>
      <input autoFocus maxLength={40} value={nameDraft} onChange={event => setNameDraft(event.target.value)} placeholder="Название этого мака" aria-label="Название мака" />
      <button type="submit" className="button primary compact" disabled={busy || !nameDraft.trim()}>Сохранить</button>
      <button type="button" className="button ghost compact" onClick={() => { setNameDraft(place.custom_name || 'Мак'); setEditingName(false); }}>Отмена</button>
    </form>}
    <p className="detail-address">{[place.address, place.city, place.region].filter(Boolean).join(', ') || 'Адрес пока не указан'}</p>
    <a className="detail-yandex" href={osmUrl} target="_blank" rel="noreferrer"><MapPin size={14}/> Открыть карту <ExternalLink size={13}/></a>
    <div className="detail-divider"/>
    <div className="detail-section-title"><b>Ваши впечатления</b><span>{placeVisits.length} / {members.length}</span></div>
    <div className="visit-person-list">
      {personCard(members.find(member => member.user_id === currentUser?.id), myVisit, true)}
      {friend && personCard(friend, friendVisit, false)}
    </div>
    <div className="rating-section">
      <div className="rating-section-head">
        <div><b>Оценка группы</b><small>{groupRating.count} из {members.length} оценили</small></div>
        <strong><Star size={15} fill="currentColor"/>{groupRating.average !== null ? groupRating.average.toFixed(1) : '—'}</strong>
      </div>
      {!ratingSchemaReady && <p className="rating-migration-hint">Чтобы сохранять оценки между устройствами, выполни supabase/migrate-v6.sql в Supabase SQL Editor.</p>}
      <div className="rating-people-list">
        {ratingPersonCard(members.find(member => member.user_id === currentUser?.id), myRating, true)}
        {friend && ratingPersonCard(friend, friendRating, false)}
      </div>
    </div>
    <div className="detail-coords"><MapPin size={12}/> {Number(place.lat).toFixed(4)}, {Number(place.lng).toFixed(4)}</div>
  </div>;
}

function RestaurantRow({
  place, visits, ratings, members, currentUserId, friendUserId,
  ratingMode, active, onClick
}) {
  const placeVisits = visits.filter(v => v.restaurant_id === place.id);
  const mine = placeVisits.some(v => v.user_id === currentUserId);
  const friend = placeVisits.some(v => v.user_id !== currentUserId);
  const status = mine && friend ? 'both' : mine ? 'mine' : friend ? 'friend' : 'empty';
  const statusText = status === 'both' ? 'Были оба' : status === 'mine' ? 'Только ты' : status === 'friend' ? 'Только друг' : 'Ещё не были';
  const placeRatings = ratings.filter(rating => rating.restaurant_id === place.id);
  const ratingAverage = getListRatingAverage(placeRatings, ratingMode, currentUserId, friendUserId);
  const ratingLabel = ratingMode === 'mine' ? 'Твоя оценка' : ratingMode === 'friend' ? 'Оценка друга' : 'Оценка группы';
  return <button className={cx('restaurant-row', active && 'active')} onClick={onClick}>
    <div className={cx('place-thumb', status)}><Store size={17} /></div>
    <div className="restaurant-main">
      <b>{place.custom_name || 'Мак'}</b>
      <span>{[place.address, place.city].filter(Boolean).join(' · ') || 'Адрес не указан'}</span>
      <div className="restaurant-row-meta">
        <i className={cx('status-dot-small', status)} />{statusText}
        {ratingAverage !== null && <span className="restaurant-row-rating" title={ratingLabel}><Star size={11} fill="currentColor"/>{ratingAverage.toFixed(1)}</span>}
      </div>
    </div>
    <div className="row-avatars">{members.slice(0, 2).map(member => {
      const visited = placeVisits.some(v => v.user_id === member.user_id);
      return <span key={member.user_id} className={cx('mini-avatar', member.user_id === currentUserId ? 'mine' : 'friend', visited && 'checked')}>
        {visited ? <Check size={10} /> : (member.display_name || '?').slice(0, 1).toUpperCase()}
      </span>;
    })}</div>
  </button>;
}

function ShareModal({ collection, members, isDemo, onClose, onCopy }) {
  return <Modal title="Ваша группа" subtitle="Пригласи одного человека в вашу общую карту." onClose={onClose}>
    <div className="share-preview"><div className="share-avatars">{members.slice(0, 2).map((m, i) => <span className={cx('avatar', i === 1 && 'avatar-alt')} key={m.user_id}>{(m.display_name || '?').slice(0, 1).toUpperCase()}</span>)}</div><div><b>{collection?.name || 'МЗС'}</b><small>{members.length} / 2 участника</small></div><BadgeCheck size={18} /></div>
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
  const [ratings, setRatings] = useState([]);
  const [ratingSchemaReady, setRatingSchemaReady] = useState(true);
  const [ratingFilter, setRatingFilter] = useState('all');
  const [needsGroup, setNeedsGroup] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showMobilePlaces, setShowMobilePlaces] = useState(false);
  const [editingPlace, setEditingPlace] = useState(null);
  const [showShare, setShowShare] = useState(false);
  const [deletePlace, setDeletePlace] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [pickMode, setPickMode] = useState(false);
  const [pendingPlace, setPendingPlace] = useState(EMPTY_PLACE);
  const noticeTimer = useRef(null);
  const detailOverlayRef = useRef(null);
  const [detailPanelHeight, setDetailPanelHeight] = useState(0);

  const activeUser = isDemo ? { id: demoActiveUser } : currentUser;
  const activeMember = members.find(m => m.user_id === activeUser?.id);

  const notify = useCallback(message => {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 3200);
  }, []);

  const applyDemo = useCallback((next) => {
    setDemoState(next); saveDemoState(next);
    setRestaurants(next.restaurants || []); setVisits(next.visits || []); setRatings(next.ratings || []); setRatingSchemaReady(true); setMembers(next.members || []); setCollection(next.collection || null);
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

    const [{ data: group, error: groupError }, { data: memberRows, error: membersError }] = await Promise.all([
      supabase.from('collections').select('*').eq('id', collectionId).single(),
      supabase.from('members').select('*').eq('collection_id', collectionId).order('joined_at')
    ]);
    if (groupError) throw groupError;
    if (membersError) throw membersError;

    let { data: linkRows, error: linksError } = await supabase.from('collection_places')
      .select('restaurant_id, custom_name, restaurant_catalog(*)')
      .eq('collection_id', collectionId).order('created_at', { ascending: false });
    // Keep the map readable before the optional v5 naming migration is applied.
    if (linksError && /custom_name|schema cache/i.test(linksError.message || '')) {
      const fallback = await supabase.from('collection_places')
        .select('restaurant_id, restaurant_catalog(*)')
        .eq('collection_id', collectionId).order('created_at', { ascending: false });
      linkRows = fallback.data;
      linksError = fallback.error;
    }
    if (linksError) throw linksError;

    const placeRows = (linkRows || []).map(row => ({
      ...(row.restaurant_catalog || {}),
      custom_name: row.custom_name || 'Мак'
    })).filter(place => place.id);
    const placeIds = placeRows.map(place => place.id);
    let visitRows = [];
    let ratingRows = [];
    let ratingsAvailable = true;
    if (placeIds.length && memberRows?.length) {
      const memberIds = memberRows.map(member => member.user_id);
      const { data, error } = await supabase.from('place_visits').select('*')
        .in('restaurant_id', placeIds).in('user_id', memberIds);
      if (error) throw error;
      visitRows = data || [];

      const { data: ratingData, error: ratingError } = await supabase.from('place_ratings').select('*')
        .in('restaurant_id', placeIds).in('user_id', memberIds);
      if (ratingError) {
        const missingRatingsTable = ratingError.code === 'PGRST205' || /place_ratings|schema cache|does not exist/i.test(ratingError.message || '');
        if (missingRatingsTable) ratingsAvailable = false;
        else throw ratingError;
      } else ratingRows = ratingData || [];
    }
    setCollection(group);
    setMembers(memberRows || []);
    setRestaurants(placeRows);
    setVisits(visitRows);
    setRatings(ratingRows);
    setRatingSchemaReady(ratingsAvailable);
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
      if (!nextSession) { setCollection(null); setAvailableGroups([]); setMembers([]); setRestaurants([]); setVisits([]); setRatings([]); setNeedsGroup(false); }
      else setTimeout(() => loadGroup(nextSession.user).catch(err => { notify(err.message); setBooting(false); }), 0);
    });
    return () => { alive = false; authListener.subscription.unsubscribe(); };
  }, [applyDemo, loadGroup, notify]);

  useEffect(() => {
    if (!isDemo || !collection) return;
    saveDemoState({ ...demoState, restaurants, visits, ratings, members, collection });
    setDemoState(old => ({ ...old, restaurants, visits, ratings, members, collection }));
  }, [isDemo, restaurants, visits, ratings, members, collection]);

  useEffect(() => {
    if (isDemo || !collection?.id || !supabase) return;
    const channel = supabase.channel(`our-macs-${collection.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'collection_places', filter: `collection_id=eq.${collection.id}` }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'place_visits' }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'place_ratings' }, refreshGroup)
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
        address: form.address.trim(), lat, lng, note: editingPlace ? (editingPlace.note || '') : '',
        source, source_id: sourceId, osm_type: form.osm_type || null,
        osm_id: form.osm_id ? Number(form.osm_id) : null,
        metadata: form.metadata || {}
      };

      if (isDemo) {
        if (editingPlace) {
          setRestaurants(old => old.map(item => item.id === editingPlace.id ? { ...item, ...payload, custom_name: form.customName?.trim() || 'Мак' } : item));
          setSelectedId(editingPlace.id);
        } else {
          const id = crypto.randomUUID();
          const place = { id, ...payload, custom_name: form.customName?.trim() || 'Мак', created_at: new Date().toISOString() };
          const nextRestaurants = [place, ...restaurants];
          const nextVisits = form.visitNow
            ? [{ id: crypto.randomUUID(), restaurant_id: id, user_id: activeUser.id, visited_on: form.visitedOn || today(), note: form.note?.trim() || '', created_at: new Date().toISOString() }, ...visits]
            : visits;
          setRestaurants(nextRestaurants); setVisits(nextVisits); setSelectedId(id);
        }
      } else if (editingPlace) {
        const { error } = await supabase.from('restaurant_catalog').update(payload).eq('id', editingPlace.id);
        if (error) throw error;
        const nextCustomName = form.customName?.trim() || 'Мак';
        if (nextCustomName !== (editingPlace.custom_name || 'Мак')) {
          const { error: nameError } = await supabase.from('collection_places')
            .update({ custom_name: nextCustomName })
            .eq('collection_id', collection.id)
            .eq('restaurant_id', editingPlace.id);
          if (nameError) {
            if (/custom_name|schema cache/i.test(nameError.message || '')) {
              throw new Error('Для изменения названий выполни supabase/migrate-v5.sql в Supabase SQL Editor.');
            }
            throw nameError;
          }
        }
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
          collection_id: collectionId, restaurant_id: place.id, added_by: currentUser.id,
          custom_name: collectionId === collection.id ? (form.customName?.trim() || 'Мак') : 'Мак'
        }));
        let { error: linkError } = await supabase.from('collection_places')
          .upsert(links, { onConflict: 'collection_id,restaurant_id', ignoreDuplicates: true });
        if (linkError && /custom_name|schema cache/i.test(linkError.message || '')) {
          const legacyLinks = links.map(({ custom_name, ...link }) => link);
          const fallback = await supabase.from('collection_places')
            .upsert(legacyLinks, { onConflict: 'collection_id,restaurant_id', ignoreDuplicates: true });
          linkError = fallback.error;
        }
        if (linkError) throw linkError;

        if (form.visitNow) {
          const { error: visitError } = await supabase.from('place_visits').upsert({
            restaurant_id: place.id, user_id: currentUser.id,
            visited_on: form.visitedOn || today(), note: form.note?.trim() || ''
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

  const saveRating = useCallback(async (place, nextRating) => {
    const complete = RATING_CATEGORIES.every(category => {
      const score = Number(nextRating?.[category.key]);
      return Number.isInteger(score) && score >= 1 && score <= 5;
    });
    if (!complete) {
      notify('Поставь оценку по всем четырём критериям');
      return false;
    }
    if (!isDemo && !ratingSchemaReady) {
      notify('Сначала выполни supabase/migrate-v6.sql в Supabase SQL Editor');
      return false;
    }
    setBusy(true);
    try {
      const ratingPayload = Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, Number(nextRating[category.key])]));
      if (isDemo) {
        setRatings(old => {
          const existing = old.find(item => item.restaurant_id === place.id && item.user_id === activeUser.id);
          if (existing) return old.map(item => item.id === existing.id ? { ...item, ...ratingPayload, updated_at: new Date().toISOString() } : item);
          return [{ id: crypto.randomUUID(), restaurant_id: place.id, user_id: activeUser.id, ...ratingPayload, updated_at: new Date().toISOString() }, ...old];
        });
      } else {
        const { error } = await supabase.from('place_ratings').upsert({
          restaurant_id: place.id,
          user_id: currentUser.id,
          ...ratingPayload,
          updated_at: new Date().toISOString()
        }, { onConflict: 'restaurant_id,user_id' });
        if (error) {
          if (error.code === 'PGRST205' || /place_ratings|schema cache|does not exist/i.test(error.message || '')) {
            setRatingSchemaReady(false);
            throw new Error('Для сохранения оценок выполни supabase/migrate-v6.sql в Supabase SQL Editor.');
          }
          throw error;
        }
        await refreshGroup();
      }
      notify('Оценка сохранена');
      return true;
    } catch (error) {
      notify(error.message || 'Не удалось сохранить оценку');
      return false;
    } finally {
      setBusy(false);
    }
  }, [isDemo, ratingSchemaReady, activeUser, currentUser, refreshGroup, notify]);

  const renamePlace = useCallback(async (place, nextName) => {
    const customName = String(nextName || '').trim().slice(0, 40);
    if (!customName) {
      notify('Название не может быть пустым');
      return false;
    }
    setBusy(true);
    try {
      if (isDemo) {
        setRestaurants(old => old.map(item => item.id === place.id ? { ...item, custom_name: customName } : item));
      } else {
        const { error } = await supabase.from('collection_places')
          .update({ custom_name: customName })
          .eq('collection_id', collection.id)
          .eq('restaurant_id', place.id);
        if (error) {
          if (/custom_name|schema cache/i.test(error.message || '')) {
            throw new Error('Чтобы включить редактирование названий, выполни supabase/migrate-v5.sql в Supabase SQL Editor.');
          }
          throw error;
        }
        await refreshGroup();
      }
      notify('Название мака обновлено');
      return true;
    } catch (error) {
      notify(error.message || 'Не удалось изменить название');
      return false;
    } finally {
      setBusy(false);
    }
  }, [isDemo, collection, refreshGroup, notify]);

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
    const friendUserId = members.find(member => member.user_id !== activeUser?.id)?.user_id || null;
    const getScore = place => getListRatingAverage(
      ratings.filter(rating => rating.restaurant_id === place.id),
      filter,
      activeUser?.id,
      friendUserId
    );

    return restaurants.filter(place => {
      const placeVisits = visits.filter(v => v.restaurant_id === place.id);
      const mine = placeVisits.some(v => v.user_id === activeUser?.id);
      const friend = placeVisits.some(v => v.user_id !== activeUser?.id);
      if (filter === 'mine' && !mine) return false;
      if (filter === 'friend' && !friend) return false;
      if (filter === 'both' && !(mine && friend)) return false;
      if (ratingFilter !== 'all') {
        const score = getScore(place);
        if (ratingFilter === 'unrated' && score !== null) return false;
        if (ratingFilter === 'rated' && score === null) return false;
        if (ratingFilter === '4plus' && (score === null || score < 4)) return false;
        if (ratingFilter === '3plus' && (score === null || score < 3)) return false;
      }
      return !q || [place.custom_name, place.name, place.city, place.region, place.address]
        .some(value => value?.toLocaleLowerCase('ru').includes(q));
    }).sort((a, b) => {
      if (ratingFilter === 'top') {
        const aRating = getScore(a) ?? -1;
        const bRating = getScore(b) ?? -1;
        if (aRating !== bRating) return bRating - aRating;
      }
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
  }, [restaurants, visits, ratings, members, search, filter, ratingFilter, activeUser?.id]);
  const selectedPlace = restaurants.find(place => place.id === selectedId) || null;

  useEffect(() => {
    const node = detailOverlayRef.current;
    if (!selectedPlace || !node) {
      setDetailPanelHeight(0);
      return undefined;
    }
    const measure = () => setDetailPanelHeight(Math.ceil(node.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [selectedPlace?.id]);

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
  const startMapPick = useCallback(form => { setPendingPlace(form); setShowAdd(false); setShowMobilePlaces(false); setPickMode(true); notify('Нажми на карте в нужном месте'); }, [notify]);

  if (booting) return <div className="loading-screen"><div className="loading-mark"><FriesMark /></div><span>Собираем вашу карту…</span></div>;
  if (isSupabaseConfigured && !session?.user && !isDemo) return <AuthScreen />;
  if (isSupabaseConfigured && session?.user && needsGroup && !isDemo) return <GroupSetup user={session.user} onCreate={createGroup} onJoin={joinGroup} onSignOut={handleSignOut} />;

  const friendMember = members.find(member => member.user_id !== activeUser?.id);
  const mineCount = new Set(visits.filter(visit => visit.user_id === activeUser?.id).map(visit => visit.restaurant_id)).size;
  const friendCount = friendMember
    ? new Set(visits.filter(visit => visit.user_id === friendMember.user_id).map(visit => visit.restaurant_id)).size
    : 0;
  const bothCount = new Set(restaurants.filter(place => {
    const ids = new Set(visits.filter(visit => visit.restaurant_id === place.id).map(visit => visit.user_id));
    return ids.has(activeUser?.id) && friendMember && ids.has(friendMember.user_id);
  }).map(place => place.id)).size;

  return <div className={cx('app-shell redesigned-app', pickMode && 'is-picking', showMobilePlaces && 'mobile-list-open')}>
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark"><FriesMark small /></div>
        <div className="brand-name"><b>Мака за строчество</b><small>МЗС · КУШАЙ И ОЦЕНИВАЙ</small></div>
      </div>
      <div className="topbar-center">
        <button className="collection-pill" onClick={() => isDemo ? notify('Группы доступны после подключения аккаунта') : setShowGroupManager(true)} title="Переключить группу">
          <span className="collection-live" />{collection?.name || 'МЗС'}<ChevronDown size={14} />
        </button>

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
          <div className="sidebar-head-actions">
            <button className="add-round" onClick={() => { setEditingPlace(null); setPendingPlace(EMPTY_PLACE); setShowAdd(true); }} title="Добавить мак"><Plus size={20} /></button>
            <button className="mobile-list-close" onClick={() => setShowMobilePlaces(false)} title="Закрыть список"><X size={18}/></button>
          </div>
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
        <label className="rating-filter-row">
          <Star size={14}/>
          <span>{filter === 'mine' ? 'Моя оценка' : filter === 'friend' ? 'Оценка друга' : 'Оценка группы'}</span>
          <select value={ratingFilter} onChange={event => setRatingFilter(event.target.value)} disabled={!isDemo && !ratingSchemaReady}>
            <option value="all">{!isDemo && !ratingSchemaReady ? 'Сначала включи оценки' : 'Любая оценка'}</option>
            <option value="top">Сначала лучшие</option>
            <option value="4plus">От 4.0 и выше</option>
            <option value="3plus">От 3.0 и выше</option>
            <option value="rated">Только оценённые</option>
            <option value="unrated">Без оценок</option>
          </select>
        </label>

        <div className="search-box"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Поиск по адресу…" /><button type="button" onClick={() => setSearch('')} aria-label="Очистить поиск" style={{display: search ? 'grid' : 'none'}}>×</button></div>

        <div className="list-label"><span>РЕСТОРАНЫ</span><span>{filteredRestaurants.length}</span></div>
        <div className="restaurant-list">
          {filteredRestaurants.length ? filteredRestaurants.map(place =>
            <RestaurantRow key={place.id} place={place} visits={visits} ratings={ratings} members={members}
              currentUserId={activeUser?.id} friendUserId={friendMember?.user_id} ratingMode={filter} active={place.id === selectedId}
              onClick={() => { setSelectedId(place.id); setShowMobilePlaces(false); }} />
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
        <div className={cx('map-view', selectedPlace && !pickMode && 'has-selected-place')} style={{ '--detail-ui-height': `${detailPanelHeight}px` }}>
          {!pickMode && <button className="mobile-list-toggle" onClick={() => setShowMobilePlaces(true)}><Layers3 size={15}/> Маки <span>{restaurants.length}</span></button>}
          <MapView restaurants={restaurants} visibleRestaurants={filteredRestaurants} visits={visits} members={members}
            currentUserId={activeUser?.id} selectedId={selectedId} onSelect={setSelectedId}
            pickMode={pickMode} onPick={onMapPick} />
          {!pickMode && <div className="map-floating-actions">
            <button className="button primary" onClick={() => { setEditingPlace(null); setPendingPlace(EMPTY_PLACE); setShowAdd(true); }}><Plus size={16} /><span>Добавить мак</span></button>
          </div>}
          {selectedPlace && !pickMode && <div className="detail-overlay" ref={detailOverlayRef}>
            <PlaceDetails place={selectedPlace} visits={visits} ratings={ratings} ratingSchemaReady={ratingSchemaReady}
              members={members} currentUser={activeUser} onToggleVisit={toggleVisit} onSaveRating={saveRating}
              onClose={() => setSelectedId(null)} onDelete={setDeletePlace}
              busy={busy} onRename={renamePlace} onEdit={() => {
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
