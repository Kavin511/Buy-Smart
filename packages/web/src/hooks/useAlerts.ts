import { useCallback, useEffect, useState } from 'react';
import type { AlertDto } from '@buy-smart/client';
import { api } from '../api.ts';

export function useAlerts(): {
  alerts: AlertDto[];
  error: string | null;
  add: (url: string, targetPrice: number) => Promise<void>;
  remove: (id: string) => Promise<void>;
  removeAll: () => Promise<void>;
  refresh: () => Promise<void>;
} {
  const [alerts, setAlerts] = useState<AlertDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setAlerts((await api.listAlerts()).alerts);
      setError(null);
    } catch {
      // A watchlist that fails to load must not take the page down with it.
      setError('Could not load your watchlist.');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const add = useCallback(async (url: string, targetPrice: number) => {
    try {
      await api.createAlert(url, targetPrice);
      setError(null);
      await refresh();
    } catch {
      setError('Could not save that price alert.');
    }
  }, [refresh]);

  const remove = useCallback(async (id: string) => {
    // Optimistic: the row disappears immediately and comes back if the call fails.
    setAlerts((current) => current.filter((a) => a.id !== id));
    try {
      await api.deleteAlert(id);
    } catch {
      setError('Could not remove that alert.');
      await refresh();
    }
  }, [refresh]);

  const removeAll = useCallback(async () => {
    try {
      await api.deleteMyData();
      setAlerts([]);
      setError(null);
    } catch {
      setError('Could not delete your data. Please try again.');
      await refresh();
    }
  }, [refresh]);

  return { alerts, error, add, remove, removeAll, refresh };
}
