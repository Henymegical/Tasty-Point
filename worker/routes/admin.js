import { adminRequest, maskEmail, readAdminRows, readAuthUsers, requireAdminUser } from '../lib/supabase.js';
import { jsonResponse } from '../lib/http.js';


function countBy(rows, key) {
  const result = new Map();
  for (const row of rows) {
    const value = row?.[key];
    if (value) result.set(value, (result.get(value) || 0) + 1);
  }
  return result;
}

export async function handleAdminOverview(request, env) {
  if (request.method !== 'GET') {
    
    return jsonResponse(405, { error: 'Method not allowed' });
  }
  
  try {
    const access = await requireAdminUser(request, env);
    if (access.error) return jsonResponse(access.error.status, { error: access.error.message });

    const warnings = [];
    const [
      authUsers,
      profiles,
      places,
      visits,
      ratings,
      collections,
      memberships,
      groupMessages,
      directMessages,
      activity,
      placeImages,
      sessions,
      savedPlaces
    ] = await Promise.all([
      readAuthUsers(env),
      readAdminRows(env, 'user_profiles', 'user_id,display_name,color_hex,status_text,status_emoji,updated_at', warnings, [
        'user_id,display_name,color_hex,updated_at',
        'user_id,display_name,updated_at',
        'user_id'
      ]),
      readAdminRows(env, 'restaurant_catalog', 'id,name,city,region,address,lat,lng,source,source_id,osm_type,osm_id,created_at', warnings, [
        'id,name,city,region,address,lat,lng,source,source_id,created_at',
        'id,name,city,region,address,lat,lng,source,created_at'
      ]),
      readAdminRows(env, 'place_visits', 'id,restaurant_id,user_id,visited_on,visit_count,note,created_at', warnings, [
        'id,restaurant_id,user_id,visited_on,note,created_at',
        'restaurant_id,user_id,visited_on,note,created_at'
      ]),
      readAdminRows(env, 'place_ratings', 'restaurant_id,user_id,room,location,food,vibe,updated_at', warnings, [
        'restaurant_id,user_id,room,location,food,vibe'
      ]),
      readAdminRows(env, 'collections', 'id,name,created_by,created_at', warnings),
      readAdminRows(env, 'members', 'collection_id,user_id,display_name,role,joined_at', warnings),
      readAdminRows(env, 'group_messages', 'id,collection_id,sender_id,created_at', warnings),
      readAdminRows(env, 'direct_messages', 'id,sender_id,recipient_id,created_at', warnings),
      readAdminRows(env, 'collection_activity', 'id,collection_id,actor_id,event_type,restaurant_id,place_name,location_snapshot,created_at', warnings, ['id,collection_id,actor_id,event_type,restaurant_id,created_at']),
      readAdminRows(env, 'place_card_images', 'restaurant_id,user_id,byte_size,updated_at', warnings),
      readAdminRows(env, 'app_usage_sessions', 'user_id,session_key,started_at,last_seen_at,active_seconds', warnings),
      readAdminRows(env, 'collection_place_saves', 'collection_id,restaurant_id,user_id,created_at', warnings)
    ]);

    let systemMetrics = null;
    const systemResponse = await adminRequest(env, 'rpc/mzs_admin_system_metrics', {
      method: 'POST',
      body: '{}'
    });
    if (systemResponse.ok) {
      systemMetrics = await systemResponse.json();
    } else {
      const detail = await systemResponse.text().catch(() => '');
      warnings.push(/PGRST202|42883|function .* does not exist|schema cache/i.test(detail)
        ? 'Сначала выполни supabase/migrate-v27.sql, чтобы включить замер размера базы и Supabase Storage.'
        : 'Не удалось получить системные размеры Supabase. Проверь серверный ключ и migrate-v27.sql.');
    }

    const profileById = new Map(profiles.map(row => [row.user_id, row]));
    const visitCounts = countBy(visits, 'user_id');
    const ratingCounts = countBy(ratings, 'user_id');
    const groupCounts = countBy(memberships, 'user_id');
    const messageCounts = new Map();
    for (const message of groupMessages) messageCounts.set(message.sender_id, (messageCounts.get(message.sender_id) || 0) + 1);
    for (const message of directMessages) {
      messageCounts.set(message.sender_id, (messageCounts.get(message.sender_id) || 0) + 1);
      messageCounts.set(message.recipient_id, (messageCounts.get(message.recipient_id) || 0) + 1);
    }

    const sessionStats = new Map();
    for (const row of sessions) {
      const current = sessionStats.get(row.user_id) || { active_seconds: 0, last_seen_at: null, sessions_count: 0 };
      current.active_seconds += Number(row.active_seconds) || 0;
      current.sessions_count += 1;
      if (!current.last_seen_at || Date.parse(row.last_seen_at) > Date.parse(current.last_seen_at)) {
        current.last_seen_at = row.last_seen_at;
      }
      sessionStats.set(row.user_id, current);
    }

    const userRows = authUsers.map(user => {
      const profile = profileById.get(user.id) || {};
      const session = sessionStats.get(user.id) || {};
      const userVisits = visits.filter(row => row.user_id === user.id);
      return {
        user_id: user.id,
        display_name: profile.display_name || user.user_metadata?.display_name || String(user.email || '').split('@')[0] || 'Участник',
        email_masked: maskEmail(user.email),
        color_hex: profile.color_hex || null,
        status_text: profile.status_text || '',
        status_emoji: profile.status_emoji || '💬',
        created_at: user.created_at || null,
        last_sign_in_at: user.last_sign_in_at || null,
        last_seen_at: session.last_seen_at || user.last_sign_in_at || null,
        visits_count: visitCounts.get(user.id) || 0,
        total_visit_count: userVisits.reduce((sum, row) => sum + (Number(row.visit_count) || 1), 0),
        ratings_count: ratingCounts.get(user.id) || 0,
        groups_count: groupCounts.get(user.id) || 0,
        messages_count: messageCounts.get(user.id) || 0,
        active_seconds: session.active_seconds || 0,
        sessions_count: session.sessions_count || 0
      };
    }).sort((a, b) => Date.parse(b.last_seen_at || b.created_at || 0) - Date.parse(a.last_seen_at || a.created_at || 0));

    const now = Date.now();
    const active24h = new Set(sessions.filter(row => now - Date.parse(row.last_seen_at || '') <= 86400000).map(row => row.user_id));
    const active7d = new Set(sessions.filter(row => now - Date.parse(row.last_seen_at || '') <= 604800000).map(row => row.user_id));
    const visitedPlaces = new Set(visits.map(row => row.restaurant_id));
    const usersWhoVisited = new Set(visits.map(row => row.user_id));
    const userNames = new Map(userRows.map(user => [user.user_id, user.display_name]));
    const placeNames = new Map(places.map(place => [place.id, place.name]));
    const groupNames = new Map(collections.map(group => [group.id, group.name]));
    const recentActivity = [...activity]
      .sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0))
      .slice(0, 20)
      .map(event => ({
        id: event.id,
        event_type: event.event_type,
        actor_name: userNames.get(event.actor_id) || 'Участник',
        place_name: event.restaurant_id ? placeNames.get(event.restaurant_id) || event.place_name : event.place_name,
        group_name: groupNames.get(event.collection_id) || '',
        created_at: event.created_at
      }));

    return jsonResponse(200, {
      generated_at: new Date().toISOString(),
      users: userRows,
      places,
      visits: visits.map(row => ({ ...row, visit_count: Number(row.visit_count) || 1 })),
      ratings,
      recent_activity: recentActivity,
      groups: collections.map(group => ({
        ...group,
        members_count: memberships.filter(member => member.collection_id === group.id).length,
        places_count: new Set(savedPlaces.filter(saved => saved.collection_id === group.id).map(saved => saved.restaurant_id)).size
      })),
      summary: {
        users_count: authUsers.length,
        users_who_visited_count: usersWhoVisited.size,
        groups_count: collections.length,
        places_count: places.length,
        visited_places_count: visitedPlaces.size,
        visits_count: visits.length,
        total_visit_count: visits.reduce((sum, row) => sum + (Number(row.visit_count) || 1), 0),
        ratings_count: ratings.length,
        notes_count: visits.filter(row => String(row.note || '').trim()).length,
        group_messages_count: groupMessages.length,
        direct_messages_count: directMessages.length,
        messages_count: groupMessages.length + directMessages.length,
        activity_events_count: activity.length,
        saved_places_count: savedPlaces.length,
        place_images_count: placeImages.length,
        sessions_count: sessions.length,
        active_users_24h: active24h.size,
        active_users_7d: active7d.size,
        active_seconds: sessions.reduce((sum, row) => sum + (Number(row.active_seconds) || 0), 0)
      },
      system_metrics: systemMetrics,
      warnings
    });
  } catch (error) {
    console.error('Admin overview failed:', error);
    return jsonResponse(500, { error: error.message || 'Не удалось загрузить статистику.' });
  }
}
