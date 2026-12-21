import { describe, expect, test } from 'bun:test'

import { getRoundedPath } from '#src/features/render/index'

describe('rounded edge paths', () => {
  test('a bend gets a quadratic corner of the requested radius', () => {
    expect(
      getRoundedPath({
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
        radius: 9,
      }),
    ).toBe('M 0 0 L 91 0 Q 100 0 100 9 L 100 100')
  })

  test('the radius is clamped to half of the shorter adjacent segment', () => {
    expect(
      getRoundedPath({
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 10 },
          { x: 200, y: 10 },
        ],
        radius: 9,
      }),
    ).toBe('M 0 0 L 95 0 Q 100 0 100 5 L 100 5 Q 100 10 105 10 L 200 10')
  })

  test('a straight edge stays a single line', () => {
    expect(
      getRoundedPath({
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
        ],
        radius: 9,
      }),
    ).toBe('M 0 0 L 50 0')
  })
})
