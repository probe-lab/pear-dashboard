// The window's side of the worker pipe: the metrics state that the worker
// sends, and queries with their answers (see lib/metrics-state.js).
const STATE = 'metrics:state '
const ANSWER = 'metrics:answer '
const CHECKED = 'metrics:checked ' // the answer to a check of the main process

/**
 * @param {object} bridge - window.bridge, see electron/preload.js.
 * @param {string} specifier - The worker, such as '/workers/main.js'.
 * @param {object} handlers
 * @param {(state: object) => void} handlers.onstate - Each new state.
 * @param {(message: string) => void} handlers.onother - Every other message.
 * @param {(code: number) => void} handlers.onexit
 */
export function connect(bridge, specifier, { onstate, onother, onexit }) {
  const decoder = new TextDecoder('utf-8')
  const waiting = new Map() // query id -> { resolve, reject }
  // Every window gets the answers of all windows, so each one starts its ids
  // somewhere else
  let nextId = Math.floor(Math.random() * 2 ** 40)
  let stopped = false

  const off = [
    bridge.onWorkerStdout(specifier, (data) => {
      console.log('worker stdout [' + specifier + ']:', decoder.decode(data))
    }),
    bridge.onWorkerStderr(specifier, (data) => {
      console.error('worker stderr [' + specifier + ']:', decoder.decode(data))
    }),
    bridge.onWorkerIPC(specifier, (data) => {
      const message = decoder.decode(data)

      if (message.startsWith(STATE)) return onstate(JSON.parse(message.slice(STATE.length)))
      if (message.startsWith(ANSWER)) return answer(JSON.parse(message.slice(ANSWER.length)))
      if (message.startsWith(CHECKED)) return

      console.log('worker ipc [' + specifier + ']:', message)
      onother(message)
    }),
    bridge.onWorkerExit(specifier, (code) => {
      stopped = true
      for (const { reject } of waiting.values()) reject(new Error('the worker stopped'))
      waiting.clear()
      for (const fn of off) fn()
      onexit(code)
    })
  ]

  function answer({ id, result, error }) {
    const query = waiting.get(id)
    if (query === undefined) return
    waiting.delete(id)
    if (error !== undefined) query.reject(new Error(error))
    else query.resolve(result)
  }

  /**
   * @param {object} request - { type, ...args }, see MetricsState.query().
   * @returns {Promise<any>} The result.
   */
  function query(request) {
    if (stopped) return Promise.reject(new Error('the worker stopped'))
    const id = nextId++
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject })
      bridge.writeWorkerIPC(specifier, 'metrics:query ' + JSON.stringify({ ...request, id }))
    })
  }

  // A worker that already runs sent its state before this window opened
  bridge.startWorker(specifier).then(() => bridge.writeWorkerIPC(specifier, 'metrics:get'))

  return { query }
}
