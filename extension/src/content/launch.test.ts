import { afterEach, describe, expect, it, vi } from 'vitest'
import { FRAME_LIFETIME_MS, LAUNCH_TIMEOUT_MS, openInFrame, watchLaunch } from './launch'

afterEach(() => vi.useRealTimers())

describe('watchLaunch', () => {
  it('reports opened when the page loses focus', () => {
    vi.useFakeTimers()
    const onResult = vi.fn()
    watchLaunch(window, onResult)

    window.dispatchEvent(new Event('blur'))
    vi.advanceTimersByTime(LAUNCH_TIMEOUT_MS)

    expect(onResult).toHaveBeenCalledOnce()
    expect(onResult).toHaveBeenCalledWith(true)
  })

  it('reports not opened when the page keeps focus', () => {
    vi.useFakeTimers()
    const onResult = vi.fn()
    watchLaunch(window, onResult)

    vi.advanceTimersByTime(LAUNCH_TIMEOUT_MS - 1)
    expect(onResult).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onResult).toHaveBeenCalledWith(false)

    window.dispatchEvent(new Event('blur'))
    expect(onResult).toHaveBeenCalledOnce()
  })

  it('reports nothing once stopped', () => {
    vi.useFakeTimers()
    const onResult = vi.fn()
    const stop = watchLaunch(window, onResult)
    stop()

    window.dispatchEvent(new Event('blur'))
    vi.advanceTimersByTime(LAUNCH_TIMEOUT_MS)
    expect(onResult).not.toHaveBeenCalled()
  })
})

describe('openInFrame', () => {
  it('opens the link in a hidden frame that removes itself later', () => {
    vi.useFakeTimers()
    const parent = document.createElement('div')
    const frame = openInFrame(parent, 'dyno://open?org=x&table=y')

    expect(parent.contains(frame)).toBe(true)
    expect(frame.getAttribute('src')).toBe('dyno://open?org=x&table=y')
    expect(frame.hidden).toBe(true)
    expect(frame.getAttribute('aria-hidden')).toBe('true')

    vi.advanceTimersByTime(FRAME_LIFETIME_MS)
    expect(parent.contains(frame)).toBe(false)
  })
})
