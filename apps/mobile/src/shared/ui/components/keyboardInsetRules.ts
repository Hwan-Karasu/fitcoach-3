export interface WindowImeGeometry {
  readonly visible: boolean;
  readonly keyboardHeight: number;
  readonly spaceBelow: number;
}

/** All distances are in dp in the same Android window. */
export function keyboardOverlap({ visible, keyboardHeight, spaceBelow }: WindowImeGeometry, reservedBottom = 0): number {
  return visible ? Math.max(0, keyboardHeight - Math.max(0, spaceBelow) - reservedBottom) : 0;
}
