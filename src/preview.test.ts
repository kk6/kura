import { describe, expect, it } from 'vitest'
import { previewPath } from './preview'

const ROOT = '/lib'
const THUMB = '/lib/.kura/thumbs/abc.jpg'

describe('previewPath', () => {
  it('GIF と WebP は、元のファイルの場所が分かれば元のファイルを出す', () => {
    expect(previewPath(ROOT, { file_name: 'a.gif', hash: 'abc' }, '/lib/x/a.gif')).toBe('/lib/x/a.gif')
    expect(previewPath(ROOT, { file_name: 'b.WEBP', hash: 'abc' }, '/lib/x/b.WEBP')).toBe('/lib/x/b.WEBP')
  })

  it('元のファイルの場所を読み込む前は、サムネイルを出す', () => {
    expect(previewPath(ROOT, { file_name: 'a.gif', hash: 'abc' }, undefined)).toBe(THUMB)
  })

  it('ほかの形式はサムネイルを出す', () => {
    expect(previewPath(ROOT, { file_name: 'a.jpg', hash: 'abc' }, '/lib/x/a.jpg')).toBe(THUMB)
    expect(previewPath(ROOT, { file_name: 'gif', hash: 'abc' }, '/lib/x/gif')).toBe(THUMB)
  })
})
