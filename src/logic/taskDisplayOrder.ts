export interface PositionedDisplayItem<T> {
  item: T;
  position: number;
}

export const enumerateDisplayGroups = <T>(
  groups: ReadonlyArray<ReadonlyArray<T>>
): Array<Array<PositionedDisplayItem<T>>> => {
  let nextPosition = 1;

  return groups.map((group) =>
    group.map((item) => ({
      item,
      position: nextPosition++
    }))
  );
};
