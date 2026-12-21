import { describe, expect, test } from 'bun:test'

import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import {
  getRouteLayout,
  getTableWidth,
  type RoutedEdge,
  tableGeometry,
} from '#src/features/layout/index'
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
import { getJunctions } from '#src/features/render/model/junctions'
import {
  estimateTextWidth,
  fitRowText,
  textLayout,
} from '#src/features/render/model/text-fit'
import { parseDbml } from '#src/features/schema/index'

import {
  makeField,
  makeRef,
  makeSchema,
  makeTable,
  positionsOf,
  sakilaLayout,
} from './support'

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

async function renderSakila() {
  const schema = parseDbml({
    name: 'sakila',
    source: await Bun.file('fixtures/public/sakila.dbml').text(),
  })
  return {
    schema,
    svg: renderSvg({ schema, positions: sakilaLayout, edges: [] }),
  }
}

function getTextNodes(svg: string, group: string) {
  const start = svg.indexOf(group)
  const end = svg.indexOf('</g>', start)
  return [
    ...svg.slice(start, end).matchAll(/<text [^>]*>([^<]*)<\/text>/g),
  ].map(([, text]) => text)
}

describe('text fitting in table rows and headers', () => {
  test('the long set type of film.special_features is cut to fit beside the name', async () => {
    const { schema, svg } = await renderSakila()
    const field = schema.tables
      .find(({ id }) => id === 'film')
      ?.fields.find(({ name }) => name === 'special_features')
    const width = getTableWidth(
      schema.tables.find(({ id }) => id === 'film') ?? makeTable('film'),
    )
    const fitted = fitRowText({
      name: field?.name ?? '',
      type: field?.type ?? '',
      width,
    })
    const nameEnd =
      textLayout.tableInset +
      estimateTextWidth({
        text: fitted.name,
        charWidth: tableGeometry.nameCharWidth,
      })
    const typeStart =
      width -
      textLayout.tableInset -
      estimateTextWidth({
        text: fitted.type,
        charWidth: tableGeometry.typeCharWidth,
      })

    expect(width).toBe(tableGeometry.maxWidth)
    expect(fitted.name).toBe('special_features')
    expect(fitted.type.endsWith('…')).toBe(true)
    expect(field?.type.startsWith(fitted.type.slice(0, -1))).toBe(true)
    expect(nameEnd + textLayout.rowGap).toBeLessThanOrEqual(typeStart)
    expect(
      getTextNodes(svg, 'data-table="film" data-name="special_features"'),
    ).toEqual(['special_features', escapeXmlText(fitted.type)])
    expect(svg).toContain(
      `data-name="special_features" data-type="${escapeXmlAttribute(field?.type ?? '')}"`,
    )
    expect(svg).toContain(
      `<title>special_features: ${escapeXmlText(field?.type ?? '')}</title>`,
    )
  })

  test('a header name longer than the widest table is cut with an ellipsis', () => {
    const name = 'a_table_name_that_is_far_too_long_for_the_widest_table'
    const schema = makeSchema({ tables: [{ ...makeTable('long'), name }] })
    const svg = renderSvg({
      schema,
      positions: positionsOf({ long: { x: 0, y: 0 } }),
      edges: [],
    })
    const [header = ''] = getTextNodes(svg, 'class="table-header"')

    expect(header.endsWith('…')).toBe(true)
    expect(name.startsWith(header.slice(0, -1))).toBe(true)
    expect(
      estimateTextWidth({
        text: header,
        charWidth: tableGeometry.headerCharWidth,
      }),
    ).toBeLessThanOrEqual(tableGeometry.maxWidth - 2 * textLayout.tableInset)
    expect(svg).toContain(`data-name="${name}">\n<title>${name}</title>`)
  })

  test('a row that fits keeps its name and type untouched', async () => {
    const { svg } = await renderSakila()
    const schema = makeSchema({
      tables: [
        {
          ...makeTable('short'),
          fields: [makeField({ name: 'film_id', type: 'smallint' })],
        },
      ],
    })

    expect(
      fitRowText({ name: 'film_id', type: 'smallint', width: 200 }),
    ).toEqual({ name: 'film_id', type: 'smallint' })
    expect(
      getTextNodes(
        renderSvg({
          schema,
          positions: positionsOf({ short: { x: 0, y: 0 } }),
          edges: [],
        }),
        'data-name="film_id"',
      ),
    ).toEqual(['film_id', 'smallint'])
    expect(
      getTextNodes(svg, 'data-table="film" data-name="description"'),
    ).toEqual(['description', 'text'])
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
    return getBridges({ schema, edges, hopRadius, clearance, bendRadius: 9 })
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

  test('no hop at a T-junction or where either line is already bending', () => {
    const bent = {
      refId: 'r1',
      points: [
        { x: 0, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: 300 },
      ],
    }
    const inBend = verticalAt(195)
    const inVerticalBend = {
      refId: 'r2',
      points: [
        { x: 100, y: 95 },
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

    for (const other of [inBend, inVerticalBend, tJunction])
      expect(bridgesOf([bent, other])).toStrictEqual([new Map(), new Map()])
  })

  test('a crossing too close to a bend of the horizontal hops on the vertical instead', () => {
    const bent = {
      refId: 'r1',
      points: [
        { x: 0, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: 300 },
      ],
    }
    const nearVerticalEnd = {
      refId: 'r2',
      points: [
        { x: 100, y: 90 },
        { x: 100, y: 300 },
      ],
    }
    const [hops, verticalHops] = bridgesOf([bent, verticalAt(190)])

    expect(hops).toStrictEqual(new Map())
    expect(verticalHops).toStrictEqual(
      new Map([[0, [{ low: 100, high: 100 }]]]),
    )
    expect(
      getRoundedPath({
        points: verticalAt(190).points,
        radius: 9,
        hopsBySegment: verticalHops ?? new Map(),
        hopRadius,
      }),
    ).toBe('M 190 0 L 190 95 A 5 5 0 0 1 190 105 L 190 200')
    expect(bridgesOf([bent, nearVerticalEnd])[0]).toStrictEqual(
      new Map([[0, [{ low: 100, high: 100 }]]]),
    )
  })

  describe('a bundle crossing a vertical', () => {
    const bundleSchema = makeSchema({
      tables: ['a', 'b', 'c', 'd', 'e'].map((id) => makeTable(id)),
      refs: [
        makeRef({ id: 'r1', from: 'a', to: 'b' }),
        makeRef({ id: 'r2', from: 'c', to: 'd' }),
        makeRef({ id: 'r4', from: 'a', to: 'e' }),
      ],
    })

    function getBundleBridges(turnAfter: number, vertical = verticalAt(100)) {
      const branch = {
        refId: 'r4',
        points: [
          { x: 0, y: 100 },
          { x: 100 + turnAfter, y: 100 },
          { x: 100 + turnAfter, y: 300 },
        ],
      }
      return getBridges({
        schema: bundleSchema,
        edges: [horizontal, branch, vertical],
        hopRadius,
        clearance,
        bendRadius: 9,
      })
    }

    const hopAt100 = new Map([[0, [{ low: 100, high: 100 }]]])

    test('hops on the vertical when a member turns too close for a hop', () => {
      for (const turnAfter of [5, 9, 13])
        expect(getBundleBridges(turnAfter)).toStrictEqual([
          new Map(),
          new Map(),
          hopAt100,
        ])
    })

    test('every member hops at the same point when the hop fits before their bends', () => {
      for (const turnAfter of [14, 18])
        expect(getBundleBridges(turnAfter)).toStrictEqual([
          hopAt100,
          hopAt100,
          new Map(),
        ])
    })

    test('never hops on both lines of one crossing', () => {
      const shortVertical = {
        refId: 'r2',
        points: [
          { x: 100, y: 90 },
          { x: 100, y: 300 },
        ],
      }

      expect(getBundleBridges(12, shortVertical)).toStrictEqual([
        hopAt100,
        new Map(),
        new Map(),
      ])
    })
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

describe('junction dots where edges with a common port split', () => {
  const schema = makeSchema({
    tables: ['a', 'b', 'c', 'd', 'e'].map((id) => makeTable(id)),
    refs: [
      makeRef({ id: 'r1', from: 'a', to: 'b' }),
      makeRef({ id: 'r2', from: 'c', to: 'b' }),
      makeRef({ id: 'r3', from: 'd', to: 'b' }),
      makeRef({ id: 'r4', from: 'e', to: 'c' }),
    ],
  })
  const port = { x: 300, y: 48 }
  const trunkTo = (y: number) => [
    { x: 0, y },
    { x: 150, y },
    { x: 150, y: port.y },
    port,
  ]

  function junctionsOf(edges: RoutedEdge[]) {
    return getJunctions({ schema, edges, cornerRadius: 9 })
  }

  test('a branch leaving the trunk gets one dot where the lines separate', () => {
    expect(
      junctionsOf([
        { refId: 'r1', points: trunkTo(200) },
        { refId: 'r2', points: trunkTo(400) },
      ]),
    ).toStrictEqual([{ x: 150, y: 191 }])
  })

  test('several edges splitting at one point get a single dot', () => {
    const branch = {
      refId: 'r3',
      points: [{ x: 300, y: 200 }, ...trunkTo(200).slice(1)],
    }

    expect(
      junctionsOf([
        { refId: 'r1', points: trunkTo(200) },
        { refId: 'r2', points: trunkTo(400) },
        branch,
      ]),
    ).toStrictEqual([{ x: 150, y: 191 }])
  })

  test('a fork where both lines bend sits where the first corner starts', () => {
    expect(
      junctionsOf([
        {
          refId: 'r1',
          points: [
            { x: 0, y: 200 },
            { x: 150, y: 200 },
            { x: 150, y: port.y },
            port,
          ],
        },
        {
          refId: 'r2',
          points: [
            { x: 250, y: 200 },
            { x: 150, y: 200 },
            { x: 150, y: port.y },
            port,
          ],
        },
      ]),
    ).toStrictEqual([{ x: 150, y: 191 }])
  })

  test('no dot when the edges part at the common port or share no port', () => {
    const apart = [
      { refId: 'r1', points: trunkTo(200) },
      {
        refId: 'r2',
        points: [
          { x: 600, y: 400 },
          { x: 400, y: 400 },
          { x: 400, y: port.y },
          port,
        ],
      },
    ]
    const unrelated = [
      { refId: 'r1', points: trunkTo(200) },
      { refId: 'r4', points: trunkTo(400) },
    ]

    expect(junctionsOf(apart)).toStrictEqual([])
    expect(junctionsOf(unrelated)).toStrictEqual([])
  })

  test('the SVG draws each dot after the edges', () => {
    const svg = renderSvg({
      schema,
      positions: positionsOf({
        a: { x: -400, y: 0 },
        b: { x: 300, y: 0 },
        c: { x: -400, y: 300 },
        d: { x: 600, y: 300 },
        e: { x: 600, y: 600 },
      }),
      edges: [
        { refId: 'r1', points: trunkTo(200) },
        { refId: 'r2', points: trunkTo(400) },
      ],
    })

    expect(svg.match(/class="junction"/g)?.length).toBe(1)
    expect(svg).toContain('<circle class="junction" cx="150" cy="191"')
    expect(svg.lastIndexOf('<path d="M 0 400')).toBeLessThan(
      svg.indexOf('class="junction"'),
    )
  })
})

describe('junction dots on a routed schema', () => {
  test('the staff trunk of sakila gets a dot where the rental edge leaves it', async () => {
    const schema = parseDbml({
      name: 'sakila',
      source: await Bun.file('fixtures/public/sakila.dbml').text(),
    })
    const route = getRouteLayout({
      routeEdges: createLibavoidRouter(await loadAvoid()).routeEdges,
    })
    const edges = route({ schema, positions: sakilaLayout })
    const staffRefIds = new Set(
      schema.refs
        .filter(({ source, target }) =>
          ['payment', 'rental'].includes(source.tableId)
            ? target.tableId === 'staff'
            : false,
        )
        .map(({ id }) => id),
    )
    const staffEdges = edges.filter(({ refId }) => staffRefIds.has(refId))
    const staffJunctions = getJunctions({
      schema,
      edges: staffEdges,
      cornerRadius: 9,
    })
    const junctions = getJunctions({ schema, edges, cornerRadius: 9 })

    expect(staffEdges.length).toBe(2)
    expect(staffJunctions.length).toBe(1)
    for (const junction of staffJunctions)
      expect(junctions).toContainEqual(junction)
  }, 30_000)
})
