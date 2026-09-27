import { useCallback, useEffect, useRef, useState } from "react";
import { problemFor } from "@/api-client.ts";
import { useApiClient } from "@/components/api-context.ts";

export interface Resource<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  status: number | null;
  reload: () => Promise<void>;
}

/** Loads an app resource and ignores responses superseded by navigation or retries. */
export function useResource<T>(
  path: string | null,
  failure: string,
): Resource<T> {
  const { callApi } = useApiClient();
  const [state, setState] = useState<Omit<Resource<T>, "reload">>({
    data: null,
    loading: path !== null,
    error: null,
    status: null,
  });
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const current = ++generation.current;
    if (!path) {
      setState({ data: null, loading: false, error: null, status: null });
      return;
    }
    setState({ data: null, loading: true, error: null, status: null });
    try {
      const result = await callApi(path);
      if (generation.current !== current) return;
      setState(
        result.status === 200
          ? {
            data: result.body as T,
            loading: false,
            error: null,
            status: result.status,
          }
          : {
            data: null,
            loading: false,
            error: result.status === 401
              ? "Your session ended."
              : problemFor(result.body, failure),
            status: result.status,
          },
      );
    } catch {
      if (generation.current === current) {
        setState({ data: null, loading: false, error: failure, status: null });
      }
    }
  }, [path, failure, callApi]);
  useEffect(() => {
    void reload();
    return () => {
      generation.current++;
    };
  }, [reload]);
  return { ...state, reload };
}
