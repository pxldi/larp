// Quotes from the chat: the text the composer sends, and how the chat splits it again.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quoteBlock, quoteLine, splitQuotes, withQuotes } from '../shared/quotes.mts'

test('one quote goes in front of the typed text', () => {
  assert.equal(withQuotes(['Use a token bucket per key.'], 'Why not a sliding window?'), '> Use a token bucket per key.\n\nWhy not a sliding window?')
})

test('every line of a quote is quoted, empty lines as a bare >', () => {
  assert.equal(quoteBlock('first line\n\n  indented\nlast  '), '> first line\n>\n>   indented\n> last')
})

test('two quotes are separated by a blank line', () => {
  assert.equal(withQuotes(['one', 'two\nlines'], 'and?'), '> one\n\n> two\n> lines\n\nand?')
})

test('quotes alone are a message', () => {
  assert.equal(withQuotes(['a', 'b'], '   '), '> a\n\n> b')
})

test('no quotes leave the typed text as it is, trimmed', () => {
  assert.equal(withQuotes([], '  hello\n'), 'hello')
})

test('CRLF and blank edges are cleaned up', () => {
  assert.equal(withQuotes(['\r\nx\r\ny\r\n\r\n'], 'z\r\n'), '> x\n> y\n\nz')
})

test('an empty quote is dropped', () => {
  assert.equal(withQuotes(['  \n ', 'kept'], ''), '> kept')
})

test('a quote in one line for its chip', () => {
  assert.equal(quoteLine('  a\n\n b\tc '), 'a b c')
})

test('split gives each quote and the text back', () => {
  const quotes = ['Use a token bucket.', 'Free plan: 60 a minute.\n\nTeam: 600.']
  assert.deepEqual(splitQuotes(withQuotes(quotes, 'Why?\nAnd how?')), [
    { quote: true, text: quotes[0] },
    { quote: true, text: quotes[1] },
    { quote: false, text: 'Why?\nAnd how?' }
  ])
})

test('split of plain text is one part', () => {
  assert.deepEqual(splitQuotes('just text\n\nmore'), [{ quote: false, text: 'just text\n\nmore' }])
})

test('a quote in the middle of a message', () => {
  assert.deepEqual(splitQuotes('before\n> quoted\nafter'), [
    { quote: false, text: 'before' },
    { quote: true, text: 'quoted' },
    { quote: false, text: 'after' }
  ])
})

test('> in a code fence is not a quote', () => {
  const text = 'look:\n```\n> not a quote\n```'
  assert.deepEqual(splitQuotes(text), [{ quote: false, text }])
})

test('a raw quote (a review) goes out as it is, fences and all, before the quotes after it', () => {
  const review = 'Code review rv-1a2b of commit 1234567, 1 comment:\n\n**R1** a.ts:3 (nit)\n```typescript\nx()\n```\nName it.'
  assert.equal(withQuotes([{ text: `\n${review}\n`, raw: true }, { text: 'one' }], 'Thanks'), `${review}\n\n> one\n\nThanks`)
})
