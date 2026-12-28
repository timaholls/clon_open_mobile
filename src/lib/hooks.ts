import { useCallback, useEffect, useRef } from 'react';

/**
 * Функция с постоянной ссылкой, которая всегда зовёт свежую версию.
 * Нужна для memo-строк списков: стрелка в renderItem на каждом рендере экрана
 * перерисовывала все сообщения/чаты (например, на каждое «печатает…»).
 */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}
