import { describe, expect, it } from 'vitest'
import { ASSET_DRAG_TYPE, readAssetDragData } from '../src/client/asset-drag.ts'

/** 模拟 dataTransfer：自定义 MIME 优先，其次 text/plain。 */
function transfer(custom: string, plain: string) {
  return { getData: (type: string) => type === ASSET_DRAG_TYPE ? custom : plain }
}

describe('素材拖拽载荷解析', () => {
  it('从自定义 MIME 解析出路径与类型', () => {
    expect(readAssetDragData(transfer(JSON.stringify({ path: '/outputs/a.png', kind: 'image' }), '')))
      .toEqual({ path: '/outputs/a.png', kind: 'image' })
  })

  it('自定义 MIME 缺失时回落 text/plain', () => {
    expect(readAssetDragData(transfer('', JSON.stringify({ path: '/outputs/b.jpg', kind: 'image' }))))
      .toEqual({ path: '/outputs/b.jpg', kind: 'image' })
  })

  it('非法 JSON、缺 path、空 path 都返回 undefined', () => {
    expect(readAssetDragData(transfer('not json', ''))).toBeUndefined()
    expect(readAssetDragData(transfer(JSON.stringify({ kind: 'image' }), ''))).toBeUndefined()
    expect(readAssetDragData(transfer(JSON.stringify({ path: '  ', kind: 'image' }), ''))).toBeUndefined()
  })

  it('两段都为空返回 undefined', () => {
    expect(readAssetDragData(transfer('', ''))).toBeUndefined()
  })
})
