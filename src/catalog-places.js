export async function findOrCreateCatalogPlace(client, payload) {
  if (!client || !payload?.source || !payload?.source_id) {
    throw new Error('Для сохранения места не хватает источника или идентификатора.');
  }

  const findExisting = async () => {
    const { data, error } = await client.from('restaurant_catalog').select('*')
      .eq('source', payload.source)
      .eq('source_id', payload.source_id)
      .maybeSingle();
    if (error) throw error;
    return data || null;
  };

  const existing = await findExisting();
  if (existing) return existing;

  const { data, error } = await client.from('restaurant_catalog')
    .insert(payload)
    .select('*')
    .single();
  if (!error && data) return data;

  // A second device may create the same OSM place between our select and insert.
  if (error?.code === '23505' || /duplicate key|unique constraint/i.test(error?.message || '')) {
    const concurrentPlace = await findExisting();
    if (concurrentPlace) return concurrentPlace;
  }
  throw error || new Error('Не удалось создать место в каталоге.');
}
