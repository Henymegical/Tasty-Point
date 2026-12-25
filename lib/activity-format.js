const clean = (value, limit = 120) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
const formatDate = value => {
  if (!value) return '';
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : clean(value, 16);
};
const averageRating = rating => {
  if (!rating) return null;
  const values = ['room', 'location', 'food', 'vibe'].map(key => Number(rating[key]))
    .filter(value => Number.isFinite(value) && value >= 1 && value <= 5);
  return values.length === 4 ? values.reduce((sum, value) => sum + value, 0) / 4 : null;
};

export function formatActivity(event, actorName = 'Участник', groupName = 'Группа') {
  const details = event?.details || {};
  const placeName = clean(event?.place_name || 'Мак', 84);
  const address = clean(event?.location_snapshot || '', 130);
  const actions = [];

  if (event?.event_type === 'place_added') {
    actions.push('Добавлен в карту');
    if (details.visited) {
      const date = formatDate(details.visited_on);
      actions.push(date ? 'Посещение: ' + date : 'Посещение отмечено');
    } else {
      actions.push('Добавлен в список · пока не посещён');
    }
    if (details.rated && details.rating_after) {
      const average = averageRating(details.rating_after);
      actions.push(average === null ? 'Оценка добавлена' : 'Оценка: ' + average.toFixed(1) + '/5');
    }
    if (details.note_changed && details.note) actions.push('Заметка: «' + clean(details.note, 72) + '»');
  } else if (event?.event_type === 'place_removed') {
    actions.push(details.personal ? 'Убран из личной коллекции' : 'Удалён из коллекции');
  } else if (event?.event_type === 'place_updated') {
    if (details.name_changed) actions.push('Название: «' + clean(details.old_name, 34) + '» → «' + clean(details.new_name, 34) + '»');
    if (details.location_changed) actions.push('Адрес: ' + (clean(details.old_location, 48) || 'не указан') + ' → ' + (clean(details.new_location, 48) || 'не указан'));
    if (!actions.length) actions.push('Данные мака обновлены');
  } else if (event?.event_type === 'favorite_added') {
    actions.push('Добавлен в избранное');
  } else if (event?.event_type === 'favorite_removed') {
    actions.push('Убран из избранного');
  } else if (event?.event_type === 'impression_saved') {
    if (details.rating_changed) {
      if (details.rating_cleared) actions.push('Оценка удалена');
      else {
        const average = averageRating(details.rating_after);
        actions.push(average === null ? 'Оценка обновлена' : 'Оценка: ' + average.toFixed(1) + '/5');
      }
    }
    if (details.visited_on && details.visited_on !== details.visited_on_before) actions.push('Посещение: ' + formatDate(details.visited_on));
    const visitCountBefore = Number(details.visit_count_before);
    const visitCountAfter = Number(details.visit_count);
    if (Number.isInteger(visitCountAfter) && visitCountAfter >= 1 && visitCountAfter <= 999
      && (!Number.isInteger(visitCountBefore) || visitCountBefore !== visitCountAfter)) {
      actions.push(Number.isInteger(visitCountBefore) && visitCountBefore > 0
        ? 'Посещений: ' + visitCountBefore + ' → ' + visitCountAfter
        : 'Посещений: ' + visitCountAfter);
    }
    if (details.visit_removed) actions.push('Посещение удалено');
    if (details.visit_day && Number(details.visit_day_delta) > 0) {
      actions.push('В этот день: ' + Number(details.visit_day_delta) + ' · ' + formatDate(details.visit_day));
    }
    if (details.photo_changed) {
      actions.push(details.photo_removed ? 'Фото удалено' : 'Фото добавлено или обновлено');
    }
    if (details.note_changed) actions.push(details.note ? 'Заметка: «' + clean(details.note, 72) + '»' : 'Заметка удалена');
    if (!actions.length) actions.push('Впечатления обновлены');
  } else {
    actions.push('Обновление мака');
  }

  return {
    title: (clean(actorName, 40) + ' · ' + clean(groupName, 48)).slice(0, 110),
    body: ['«' + placeName + '»', address, actions.join(' · ')].filter(Boolean).join('\n').slice(0, 300)
  };
}
