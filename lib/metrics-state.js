// What the window shows about one totals database: the connection, a summary
// of the totals, and the answers to its queries. The worker sends each new
// state to the window, and the window asks for the series and rows it shows.
const Reader = require('pear-metrics-collector/lib/reader')
const Totals = require('./totals')
const browse = require('./browse')

// A new copy of the database gets hundreds of changes in a second while it
// catches up. One read after this time covers them.
const READ_WAIT = 250 // ms

module.exports = class MetricsState {
  /**
   * @param {Corestore} store - Where the copy of the totals database is
   *   stored. Stays open on close.
   * @param {object} opts
   * @param {HyperDHT} opts.dht - Used to reach the blind peers. Stays open on
   *   close.
   * @param {(state: object) => void} opts.onchange - Gets `state` each time
   *   it changed.
   * @param {(answer: object) => void} opts.onanswer - Gets the answer to each
   *   query, see query().
   */
  constructor(store, { dht, onchange, onanswer }) {
    this.store = store
    this.dht = dht
    this.onchange = onchange
    this.onanswer = onanswer

    // `token` is 'none', 'invalid' or 'ok'. `revision` goes up each time the
    // totals were read again: the window then asks again for what it shows.
    // `summary` is what Totals.summary() returns.
    this.state = {
      token: 'none',
      error: null,
      connected: false,
      revision: 0,
      summary: new Totals().summary()
    }

    // The totals database. Today a reader opens it with a read token. The
    // rest of this class only needs its rows and an event when they change.
    this._reader = null
    this._totals = new Totals()
    this._reading = false
    this._changed = false
    this._closing = false
  }

  /** Gives the state again, such as for a window that opens later. */
  send() {
    if (!this._closing) this.onchange(this.state)
  }

  /**
   * Opens the totals database of a read token. Only the first call counts.
   *
   * @param {string} token - The read token, or '' if there is none.
   */
  async open(token) {
    if (this._reader !== null || this._closing) return
    if (token === '') return this.send()

    try {
      this._reader = new Reader(this.store, { dht: this.dht, token })
    } catch (err) {
      this.state.token = 'invalid'
      this.state.error = err.message
      return this.send()
    }

    this.state.token = 'ok'
    this.state.error = null
    this._reader.on('update', () => this._read())
    this._reader.on('connect', () => this._connected(true))
    this._reader.on('disconnect', () => this._connected(false))

    try {
      await this._reader.ready()
      this._read() // the rows from the last run, before any connection
    } catch (err) {
      this.state.error = err.message
      this.send()
    }
  }

  async close() {
    this._closing = true
    if (this._reader !== null) await this._reader.close()
  }

  /**
   * Answers a query of the window with `onanswer({ id, result })`, or
   * `onanswer({ id, error })`.
   *
   * @param {string} json - { id, type, ...args }. `type` is one of:
   *   - 'series': args as Totals.series() takes them
   *   - 'list': { path, after }, see lib/browse.js
   *   - 'get': { path }
   *   - 'run': { line }, a command of the collector's terminal
   */
  async query(json) {
    let id = null
    try {
      const query = JSON.parse(json)
      id = query.id
      this._answer(id, null, await this._run(query))
    } catch (err) {
      this._answer(id, err.message, null)
    }
  }

  async _run({ type, id, ...args }) {
    if (type === 'series') return this._totals.series(args)

    if (this._reader === null || !this._reader.opened) throw new Error('no database is open')
    const bee = this._reader.bee

    if (type === 'list') {
      return await browse.list(bee, text(args.path), { after: args.after ?? null })
    }
    if (type === 'get') return await browse.get(bee, text(args.path))
    if (type === 'run') return await browse.run(bee, text(args.line))
    throw new Error('unknown query: ' + type)
  }

  _answer(id, error, result) {
    if (this._closing) return
    this.onanswer(error === null ? { id, result } : { id, error })
  }

  _connected(connected) {
    this.state.connected = connected
    this.send()
  }

  // Reads the rows again after a change, and once more if they changed in
  // the meantime
  async _read() {
    this._changed = true
    if (this._reading) return
    this._reading = true

    while (this._changed && !this._closing) {
      await new Promise((resolve) => setTimeout(resolve, READ_WAIT))
      if (this._closing) break
      this._changed = false

      try {
        await this._totals.read(this._reader.bee)
        this.state.summary = this._totals.summary()
        this.state.revision++
        this.state.error = null
      } catch (err) {
        this.state.error = err.message
      }
      this.send()
    }

    this._reading = false
  }
}

function text(value) {
  if (typeof value !== 'string') throw new Error('not a valid path')
  return value
}
