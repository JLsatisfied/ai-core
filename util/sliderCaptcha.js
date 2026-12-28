const crypto = require('crypto')

const WIDTH = 320
const HEIGHT = 160
const SIZE = 44
const BUMP = 9
const PIECE_WIDTH = SIZE + BUMP
const TOLERANCE = 8
const CHALLENGE_TTL_MS = 2 * 60 * 1000
const PASS_TTL_MS = 2 * 60 * 1000

const rand = (min, max) => crypto.randomInt(min, max + 1)

const piecePath = () => {
    const mid = SIZE / 2
    return [
        'M 0 0',
        `H ${SIZE}`,
        `V ${mid - BUMP}`,
        `A ${BUMP} ${BUMP} 0 0 0 ${SIZE} ${mid + BUMP}`,
        `V ${SIZE}`,
        'H 0',
        'Z'
    ].join(' ')
}

const pick = (list) => list[rand(0, list.length - 1)]

const palettes = [
    ['#1d4ed8', '#38bdf8', '#fbbf24', '#f8fafc', '#1e3a8a'],
    ['#0f766e', '#5eead4', '#f97316', '#ecfeff', '#115e59'],
    ['#9a3412', '#fb7185', '#fde68a', '#fff7ed', '#7c2d12'],
    ['#6d28d9', '#c4b5fd', '#34d399', '#f5f3ff', '#4c1d95'],
    ['#0f172a', '#38bdf8', '#f472b6', '#e2e8f0', '#1e293b'],
    ['#365314', '#a3e635', '#facc15', '#f7fee7', '#3f6212'],
    ['#9f1239', '#fda4af', '#67e8f9', '#fff1f2', '#881337'],
    ['#1e3a5f', '#f59e0b', '#94a3b8', '#f8fafc', '#0f172a']
]

const speckles = (color) => {
    const marks = []
    const count = rand(5, 11)
    for (let i = 0; i < count; i += 1) {
        const x = rand(6, WIDTH - 6)
        const y = rand(6, HEIGHT - 6)
        if (rand(0, 1) === 0) {
            marks.push(`<circle cx="${x}" cy="${y}" r="${rand(2, 7)}" fill="${color}" opacity="${(rand(25, 70) / 100).toFixed(2)}"/>`)
        } else {
            const size = rand(4, 10)
            marks.push(`<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="2" fill="${color}" opacity="${(rand(22, 60) / 100).toFixed(2)}"/>`)
        }
    }
    return marks.join('')
}

const blobs = (colors) => {
    const shapes = [`<rect width="${WIDTH}" height="${HEIGHT}" fill="${colors[0]}"/>`]
    for (let i = 0; i < 5; i += 1) {
        shapes.push(
            `<circle cx="${rand(0, WIDTH)}" cy="${rand(0, HEIGHT)}" r="${rand(22, 58)}" fill="${colors[(i % 3) + 1]}" opacity="${(rand(55, 88) / 100).toFixed(2)}"/>`
        )
    }
    return shapes.join('') + speckles(colors[3])
}

const stripes = (colors) => {
    const vertical = rand(0, 1) === 0
    const shapes = [`<rect width="${WIDTH}" height="${HEIGHT}" fill="${colors[0]}"/>`]
    const step = rand(16, 28)
    for (let pos = -20, i = 0; pos < (vertical ? WIDTH : HEIGHT) + 20; pos += step, i += 1) {
        const fill = colors[(i % 3) + 1]
        if (vertical) {
            shapes.push(`<rect x="${pos}" y="0" width="${rand(8, 16)}" height="${HEIGHT}" fill="${fill}" opacity="0.82" transform="rotate(${rand(-18, 18)} ${pos} 80)"/>`)
        } else {
            shapes.push(`<rect x="0" y="${pos}" width="${WIDTH}" height="${rand(8, 16)}" fill="${fill}" opacity="0.82"/>`)
        }
    }
    return shapes.join('') + speckles(colors[3])
}

const waves = (colors) => {
    const shapes = [`<rect width="${WIDTH}" height="${HEIGHT}" fill="${colors[0]}"/>`]
    for (let band = 0; band < 4; band += 1) {
        const base = 28 + band * 32 + rand(-6, 6)
        const amp = rand(10, 22)
        let d = `M 0 ${base}`
        for (let x = 0; x < WIDTH; x += 40) {
            const crest = band % 2 === 0 ? -amp : amp
            d += ` Q ${x + 20} ${base + crest} ${x + 40} ${base}`
        }
        d += ` V ${HEIGHT} H 0 Z`
        shapes.push(`<path d="${d}" fill="${colors[(band % 3) + 1]}" opacity="0.78"/>`)
    }
    return shapes.join('') + speckles(colors[3])
}

const tiles = (colors) => {
    const cell = pick([20, 24, 32])
    const shapes = [`<rect width="${WIDTH}" height="${HEIGHT}" fill="${colors[4]}"/>`]
    for (let y = 0; y < HEIGHT; y += cell) {
        for (let x = 0; x < WIDTH; x += cell) {
            if (rand(0, 2) === 0) continue
            shapes.push(`<rect x="${x + 1}" y="${y + 1}" width="${cell - 2}" height="${cell - 2}" rx="3" fill="${colors[rand(0, 3)]}" opacity="${(rand(55, 95) / 100).toFixed(2)}"/>`)
        }
    }
    return shapes.join('')
}

const shards = (colors) => {
    const shapes = [`<rect width="${WIDTH}" height="${HEIGHT}" fill="${colors[0]}"/>`]
    for (let i = 0; i < 9; i += 1) {
        const x = rand(-10, WIDTH - 20)
        const y = rand(-10, HEIGHT - 20)
        const w = rand(36, 90)
        const h = rand(28, 70)
        shapes.push(
            `<polygon points="${x},${y + h} ${x + w / 2},${y} ${x + w},${y + h - rand(0, 16)}" fill="${colors[(i % 3) + 1]}" opacity="${(rand(50, 85) / 100).toFixed(2)}"/>`
        )
    }
    return shapes.join('') + speckles(colors[3])
}

const rings = (colors) => {
    const cx = rand(70, 250)
    const cy = rand(40, 120)
    const shapes = [`<rect width="${WIDTH}" height="${HEIGHT}" fill="${colors[0]}"/>`]
    for (let i = 6; i >= 1; i -= 1) {
        shapes.push(`<circle cx="${cx}" cy="${cy}" r="${i * rand(14, 18)}" fill="none" stroke="${colors[(i % 3) + 1]}" stroke-width="${rand(6, 12)}" opacity="0.85"/>`)
    }
    shapes.push(`<circle cx="${rand(20, 300)}" cy="${rand(20, 140)}" r="${rand(16, 34)}" fill="${colors[2]}" opacity="0.7"/>`)
    return shapes.join('') + speckles(colors[3])
}

const makePattern = () => pick([blobs, stripes, waves, tiles, shards, rings])(pick(palettes))

const svgWrap = (width, height, body) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`

const createSliderChallenge = () => {
    const x = rand(78, WIDTH - PIECE_WIDTH - 12)
    const y = rand(14, HEIGHT - SIZE - 14)
    const path = piecePath()
    const pattern = makePattern()
    const bg = svgWrap(WIDTH, HEIGHT, [
        '<defs>',
        '<mask id="hole">',
        `<rect width="${WIDTH}" height="${HEIGHT}" fill="#fff"/>`,
        `<path d="${path}" transform="translate(${x} ${y})" fill="#000"/>`,
        '</mask>',
        '</defs>',
        `<g mask="url(#hole)">${pattern}</g>`,
        `<path d="${path}" transform="translate(${x} ${y})" fill="rgba(15, 23, 42, 0.38)" stroke="rgba(255,255,255,0.7)" stroke-width="1.2"/>`
    ].join(''))
    // 裁切不能和位移写在同一个元素上，否则图案会被移出画布，滑块只剩空心描边
    const piece = svgWrap(PIECE_WIDTH, SIZE, [
        '<defs>',
        `<clipPath id="piece"><path d="${path}"/></clipPath>`,
        '</defs>',
        '<g clip-path="url(#piece)">',
        `<g transform="translate(${-x} ${-y})">${pattern}</g>`,
        '</g>',
        `<path d="${path}" fill="none" stroke="rgba(255,255,255,0.92)" stroke-width="1.4"/>`
    ].join(''))

    return {
        x,
        y,
        width: WIDTH,
        height: HEIGHT,
        pieceWidth: PIECE_WIDTH,
        pieceHeight: SIZE,
        bg,
        piece,
        expiresAt: Date.now() + CHALLENGE_TTL_MS
    }
}

const challengeAlive = (challenge) =>
    Boolean(challenge && challenge.expiresAt > Date.now() && Number.isFinite(challenge.x))

const passAlive = (passedAt) =>
    Boolean(passedAt && Date.now() - passedAt <= PASS_TTL_MS)

module.exports = {
    TOLERANCE,
    createSliderChallenge,
    challengeAlive,
    passAlive
}
