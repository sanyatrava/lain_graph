import { useCallback, useEffect, useState } from 'react';
import { fetchInvestigations } from '../investigations';
import type { InvestigationItem } from '../investigations';

/** Загружает список расследований. Сама выборка данных живёт в src/investigations.ts */
export function useInvestigations(enabled: boolean) {
  const [items, setItems] = useState<InvestigationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await fetchInvestigations());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось получить список расследований');
    } finally {
      setLoading(false);
    }
  }, []);

  // список обновляется каждый раз, когда вкладка открывается
  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  return { items, loading, error, reload };
}