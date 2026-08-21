import { useCallback, useRef, useState } from 'react';
import { ApiError, type ComparisonDto } from '@buy-smart/client';
import { api } from '../api.ts';

export type CompareState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly url: string }
  | { readonly status: 'ready'; readonly comparison: ComparisonDto }
  | { readonly status: 'error'; readonly error: ApiError };

export function useCompare(): {
  state: CompareState;
  compare: (url: string) => Promise<void>;
  reset: () => void;
} {
  const [state, setState] = useState<CompareState>({ status: 'idle' });
  const inFlight = useRef<AbortController | null>(null);

  const compare = useCallback(async (url: string) => {
    // Cancel the previous lookup. Without this, a slow first request can land
    // after a fast second one and overwrite the newer result.
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;

    setState({ status: 'loading', url });
    try {
      const comparison = await api.compare(url, controller.signal);
      if (controller.signal.aborted) return;
      setState({ status: 'ready', comparison });
    } catch (error) {
      if (controller.signal.aborted) return;
      setState({
        status: 'error',
        error: error instanceof ApiError
          ? error
          : new ApiError({ code: 'internal_error', message: 'Something went wrong.' }),
      });
    }
  }, []);

  const reset = useCallback(() => {
    inFlight.current?.abort();
    setState({ status: 'idle' });
  }, []);

  return { state, compare, reset };
}
