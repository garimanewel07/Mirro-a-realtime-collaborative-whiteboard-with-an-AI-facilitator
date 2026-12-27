import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

// const [data, reload, error] = useApi('/boards/1/comments')
// Loads once and again whenever reload() is called.
export function useApi(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const reload = useCallback(async () => {
    try {
      setData(await api(path));
      setError(null);
    } catch (err) {
      setError(err); // keep showing the old data
    }
  }, [path]);
  useEffect(() => { reload(); }, [reload]);
  return [data, reload, error];
}
