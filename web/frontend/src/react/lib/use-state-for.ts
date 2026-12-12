/**
 * State that belongs to one value of `key`: when the key changes it starts
 * again from `initial`. Reset during render, as React advises for state that
 * follows a prop, so the old value is never painted under the new key; an
 * effect would paint it once and then reset it.
 */
import { useState, type Dispatch, type SetStateAction } from "react";

export function useStateFor<T>(key: unknown, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState(initial);
  const [stateKey, setStateKey] = useState(key);
  if (!Object.is(stateKey, key)) {
    setStateKey(key);
    setState(initial);
    return [initial, setState];
  }
  return [state, setState];
}
