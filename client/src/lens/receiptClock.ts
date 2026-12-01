import { useRef } from "react";

export function elapsedReceiptMs(
  updatedAt: number,
  wallNow: number,
  monoAtReceipt: number,
  monoNow: number,
  previousAge = 0
) {
  return updatedAt > 0
    ? Math.max(previousAge, wallNow - updatedAt, monoNow - monoAtReceipt)
    : Infinity;
}

export function useReceiptAge(updatedAt: number, wallNow: number) {
  const now = performance.now();
  const observed = useRef({ updatedAt, monoAtReceipt: now, age: 0 });
  if (observed.current.updatedAt !== updatedAt)
    observed.current = { updatedAt, monoAtReceipt: now, age: 0 };
  observed.current.age = elapsedReceiptMs(
    updatedAt,
    Math.max(wallNow, Date.now()),
    observed.current.monoAtReceipt,
    now,
    observed.current.age
  );
  return observed.current.age;
}
