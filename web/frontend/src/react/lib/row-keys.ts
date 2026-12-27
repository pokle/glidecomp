/**
 * Keys for a list of rows that has no ids of its own — the start gates, a
 * list of plain strings.
 *
 * An index is not a key for a list a reader removes rows from: remove gate 2
 * of 3 and React gives gate 3's row, its time picker and its focus to what
 * was gate 2's key. Here a row keeps its key while the rows before it are
 * removed. Rows added at the end get new keys; a list cut short from outside
 * (a new series generated, the draft reset) drops the keys past its end.
 */
import { useRef } from "react";

export interface RowKeys {
  /** One key per row, for a list now `count` long. */
  sync(count: number): number[];
  /** Row `index` is being removed: its key goes with it. */
  remove(index: number): void;
}

export function createRowKeys(): RowKeys {
  const keys: number[] = [];
  let next = 0;
  return {
    sync(count) {
      while (keys.length < count) keys.push(next++);
      if (keys.length > count) keys.length = count;
      return keys.slice();
    },
    remove(index) {
      if (index >= 0 && index < keys.length) keys.splice(index, 1);
    },
  };
}

/** {@link createRowKeys} held for the life of a component. */
export function useRowKeys(count: number): { keys: number[]; remove: (index: number) => void } {
  const ref = useRef<RowKeys | null>(null);
  ref.current ??= createRowKeys();
  const rowKeys = ref.current;
  return { keys: rowKeys.sync(count), remove: (index) => rowKeys.remove(index) };
}
