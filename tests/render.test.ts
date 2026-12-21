import { describe, expect, test } from 'bun:test'

import type { RoutedEdge } from '#src/features/layout/index'
import {
  getRoundedPath,
  renderSchemaPage,
  renderSvg,
  renderVariantPage,
} from '#src/features/render/index'
import { getBridges } from '#src/features/render/model/bridges'
import {
  escapeXmlAttribute,
  escapeXmlText,
} from '#src/features/render/model/escape'
import { parseDbml } from '#src/features/schema/index'

import { makeRef, makeSchema, makeTable, positionsOf } from './support'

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

const hostile = `</title><script>alert("x")</script> & 'q' ]]>`

const notedSource = `
Table "film" {
  "film_id" int [pk, increment, note: 'Surrogate key']
  "title" varchar(255) [not null, unique, default: 'untitled', note: '''
    Shown in the catalog.
    Second line.
  ''']
  "rating" text
  Note: '''${hostile}'''
}

Table "inventory" {
  "inventory_id" int [pk]
  "film_id" int [ref: > "film"."film_id", note: 'Stock <b>"copy"</b> of a film']
}

TableGroup catalog [note: '''${hostile}'''] {
  "film"
  "inventory"
}
`

function renderNoted() {
  const schema = parseDbml({ name: 'noted', source: notedSource })
  const positions = positionsOf({
    film: { x: 0, y: 0 },
    inventory: { x: 400, y: 0 },
  })
  return {
    svg: renderSvg({ schema, positions, edges: [] }),
    page: renderSchemaPage({
      title: `noted ${hostile}`,
      schema,
      positions,
      edges: [],
    }),
  }
}

describe('XML escaping', () => {
  test('text keeps line breaks and escapes markup, quotes, ampersands and CDATA ends', () => {
    expect(escapeXmlText(`a\n${hostile}`)).toBe(
      'a\n&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39; ]]&gt;',
    )
  })

  test('attributes also encode line breaks and tabs so XML keeps them', () => {
    expect(escapeXmlAttribute('a\nb\r\tc"<&>')).toBe(
      'a&#10;b&#13;&#9;c&quot;&lt;&amp;&gt;',
    )
  })

  test('characters XML cannot hold are dropped, other unicode stays', () => {
    expect(escapeXmlText('a\u0000b\u0001c\u001fd\ud800e→😀')).toBe('abcde→😀')
  })
})

describe('tooltip data in the SVG', () => {
  test('table headers, field rows and group labels carry their details and a title', () => {
    const { svg } = renderNoted()

    expect(svg).toContain(
      '<g class="field" data-kind="field" data-table="film" data-name="title" data-type="varchar(255)" data-flags="not null&#10;unique&#10;default &#39;untitled&#39;" data-note="Shown in the catalog.&#10;Second line.">\n<title>title: varchar(255)\nnot null · unique · default &#39;untitled&#39;\nShown in the catalog.\nSecond line.</title>',
    )
    expect(svg).toContain(
      '<g class="field" data-kind="field" data-table="film" data-name="film_id" data-type="int" data-flags="PK&#10;increment" data-note="Surrogate key">',
    )
    expect(svg).toContain(
      '<g class="field" data-kind="field" data-table="inventory" data-name="film_id" data-type="int" data-flags="FK → film.film_id" data-note="Stock &lt;b&gt;&quot;copy&quot;&lt;/b&gt; of a film">',
    )
    expect(svg).toContain(
      '<g class="field" data-kind="field" data-table="film" data-name="rating" data-type="text">\n<title>rating: text</title>',
    )
    expect(svg).toContain(
      '<g class="table-header" data-kind="table" data-table="film" data-name="film" data-note="&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39; ]]&gt;">\n<title>film\n&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39; ]]&gt;</title>',
    )
    expect(svg).toContain(
      '<g class="table-header" data-kind="table" data-table="inventory" data-name="inventory">\n<title>inventory</title>',
    )
    expect(svg).toContain(
      '<g class="group-label" data-kind="group" data-group="catalog" data-name="catalog" data-note="&lt;/title&gt;',
    )
  })

  test('a note marker is drawn only on elements with a note', () => {
    const { svg } = renderNoted()

    expect(svg.match(/class="note-marker"/g)?.length).toBe(5)
  })

  test('user text never appears unescaped', () => {
    const { svg } = renderNoted()

    expect(svg).not.toContain('<script')
    expect(svg).not.toContain(']]>')
    expect(svg).not.toContain('<b>')
  })
})

describe('schema page', () => {
  test('embeds the SVG with the tooltip and zoom script and escapes the title', () => {
    const { page, svg } = renderNoted()

    expect(page).toContain(svg)
    expect(page).toContain('<div id="tooltip" role="tooltip" hidden></div>')
    expect(page).toContain(
      '<title>noted &lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39; ]]&gt;</title>',
    )
    expect(page).toContain("closest('[data-kind]')")
    expect(page).toContain('textContent')
    expect(page).not.toContain('innerHTML')
    expect(page.match(/<script/g)?.length).toBe(1)
    expect(page).not.toContain(']]>')
    expect(page).not.toContain('alert("x")')
    expect(page).not.toContain('<b>')
  })
})

describe('bench variant page', () => {
  test('escapes the label in the title and the hint and links back', () => {
    const page = renderVariantPage({
      schemaName: 'noted',
      label: hostile,
      svg: '<svg viewBox="0 0 1 1"/>',
    })

    expect(page).toContain(
      '<strong>&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39; ]]&gt;</strong> · hover a table, field or group for details · scroll to zoom, drag to pan, double-click to fit · <a href="index.html">back</a>',
    )
    expect(page.match(/<script/g)?.length).toBe(1)
  })
})

function verticalAt(x: number, refId = 'r2') {
  return {
    refId,
    points: [
      { x, y: 0 },
      { x, y: 200 },
    ],
  }
}

describe('bridges at edge crossings', () => {
  const schema = makeSchema({
    tables: ['a', 'b', 'c', 'd'].map((id) => makeTable(id)),
    refs: [
      makeRef({ id: 'r1', from: 'a', to: 'b' }),
      makeRef({ id: 'r2', from: 'c', to: 'd' }),
      makeRef({ id: 'r3', from: 'c', to: 'b' }),
    ],
  })
  const hopRadius = 5
  const clearance = 19
  const horizontal = {
    refId: 'r1',
    points: [
      { x: 0, y: 100 },
      { x: 200, y: 100 },
    ],
  }

  function bridgesOf(edges: RoutedEdge[]) {
    return getBridges({ schema, edges, hopRadius, clearance })
  }

  test('the horizontal segment hops over the vertical one at the crossing', () => {
    const [hops, verticalHops] = bridgesOf([horizontal, verticalAt(100)])

    expect(hops).toStrictEqual(new Map([[0, [{ low: 100, high: 100 }]]]))
    expect(verticalHops).toStrictEqual(new Map())
    expect(
      getRoundedPath({
        points: horizontal.points,
        radius: 9,
        hopsBySegment: hops ?? new Map(),
        hopRadius,
      }),
    ).toBe('M 0 100 L 95 100 A 5 5 0 0 1 105 100 L 200 100')
  })

  test('a hop on a right-to-left segment still bulges upwards', () => {
    const reversed = { ...horizontal, points: horizontal.points.toReversed() }
    const [hops] = bridgesOf([reversed, verticalAt(60)])

    expect(
      getRoundedPath({
        points: reversed.points,
        radius: 9,
        hopsBySegment: hops ?? new Map(),
        hopRadius,
      }),
    ).toBe('M 200 100 L 65 100 A 5 5 0 0 0 55 100 L 0 100')
  })

  test('edges that share a port do not hop over each other', () => {
    expect(bridgesOf([horizontal, verticalAt(100, 'r3')])).toStrictEqual([
      new Map(),
      new Map(),
    ])
  })

  test('no hop near a bend, at a segment end or at a T-junction', () => {
    const bent = {
      refId: 'r1',
      points: [
        { x: 0, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: 300 },
      ],
    }
    const nearBend = verticalAt(190)
    const nearVerticalEnd = {
      refId: 'r2',
      points: [
        { x: 100, y: 90 },
        { x: 100, y: 300 },
      ],
    }
    const tJunction = {
      refId: 'r2',
      points: [
        { x: 50, y: 0 },
        { x: 50, y: 100 },
      ],
    }

    for (const other of [nearBend, nearVerticalEnd, tJunction])
      expect(bridgesOf([bent, other])[0]).toStrictEqual(new Map())
  })

  test('crossings closer than three hop radii merge into one wider hop', () => {
    const [hops] = bridgesOf([
      horizontal,
      verticalAt(100),
      verticalAt(110),
      verticalAt(150),
    ])

    expect(hops).toStrictEqual(
      new Map([
        [
          0,
          [
            { low: 100, high: 110 },
            { low: 150, high: 150 },
          ],
        ],
      ]),
    )
    expect(
      getRoundedPath({
        points: horizontal.points,
        radius: 9,
        hopsBySegment: hops ?? new Map(),
        hopRadius,
      }),
    ).toBe(
      'M 0 100 L 95 100 A 10 5 0 0 1 115 100 L 145 100 A 5 5 0 0 1 155 100 L 200 100',
    )
  })

  test('hops keep the rounded bends and sit on the drawn SVG path', () => {
    const bent = {
      refId: 'r1',
      points: [
        { x: 0, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: 300 },
      ],
    }
    const svg = renderSvg({
      schema,
      positions: positionsOf({
        a: { x: -400, y: 0 },
        b: { x: 400, y: 0 },
        c: { x: -400, y: 400 },
        d: { x: 400, y: 400 },
      }),
      edges: [bent, verticalAt(100)],
    })

    expect(svg).toContain(
      'd="M 0 100 L 95 100 A 5 5 0 0 1 105 100 L 191 100 Q 200 100 200 109 L 200 300"',
    )
    expect(svg).toContain('d="M 100 0 L 100 200"')
  })
})
