// What the window shows about one totals database: the setup, the
// connection, a summary of the totals, and the answers to its queries. The
// worker sends each new state to the window, and the window asks for the
// series and rows it shows.
//
// A setup says what to open, and how:
//   { mode: 'read', readToken }       reads the totals that collectors publish
//   { mode: 'collect', collector }    is one more collector of the app, with
//                                     the content of its collector.json
const b4a = require('b4a')
const Collector = require('pear-metrics-collector')
const ReadToken = require('pear-metrics-collector/lib/read-token')
const Totals = require('./totals')
const browse = require('./browse')
const installs = require('./installs')

// A new copy of the database gets hundreds of changes in a second while it
// catches up. One read after this time covers them.
const READ_WAIT = 250 // ms

// In collect mode, each sample changes a total that the collector did not
// write yet. Counting these totals reads all sample rows, so a new sample
// starts a read only after this time.
const SAMPLE_WAIT = 5000 // ms

// The window is closed at night. A collector that was away for longer than
// this does not read the samples that it missed, and a sample that is older
// than 24 hours does not count in any case.
const MAX_OUTAGE = 24 * 60 * 60_000

const SECRET_KEY = /^[0-9a-f]{64}$/

module.exports = class MetricsState {
  /**
   * @param {Corestore} store - Where the copy of the totals database is
   *   stored, and in collect mode also the install logs. Not a store that
   *   the caller replicates with other peers. Stays open on close.
   * @param {object} opts
   * @param {Hyperswarm} opts.swarm - Used to reach the blind peers and the
   *   collectors, and in collect mode to announce this one. Stays open on
   *   close.
   * @param {(state: object) => void} opts.onchange - Gets `state` each time
   *   it changed.
   * @param {(answer: object) => void} opts.onanswer - Gets the answer to each
   *   query, see query().
   */
  constructor(store, { swarm, onchange, onanswer }) {
    this.store = store
    this.swarm = swarm
    this.onchange = onchange
    this.onanswer = onanswer

    // `setup` is null before the first setup, then 'none', 'invalid' or 'ok'.
    // `mode` is 'read' or 'collect', or null without a valid setup.
    // `writable` is true when this collector can write totals to the
    // database. `revision` goes up each time the totals were read again: the
    // window then asks again for what it shows. `summary` is what
    // Totals.summary() returns.
    this.state = {
      setup: null,
      mode: null,
      error: null,
      connected: false,
      writable: false,
      revision: 0,
      summary: new Totals().summary()
    }

    // The Collector that is open: read-only, or one that collects
    this._source = null
    this._totals = new Totals()
    this._setting = Promise.resolve()
    this._reading = false
    this._changed = false
    this._sampleTimer = null
    this._closing = false
  }

  /**
   * Checks a setup without opening anything.
   *
   * @param {object | null} setup
   * @returns {{ ok: boolean, mode: string | null, error?: string, blindPeers?: number }}
   *   `blindPeers` is the number of blind peers that hold the totals.
   */
  static check(setup) {
    const mode = isObject(setup) && typeof setup.mode === 'string' ? setup.mode : null

    try {
      if (mode === 'read') {
        return { ok: true, mode, blindPeers: ReadToken.decode(setup.readToken).blindPeers.length }
      }
      if (mode !== 'collect') throw new Error('no mode')

      const { collector } = setup
      if (!isObject(collector)) throw new Error('not a collector.json')
      if (typeof collector.token !== 'string') throw new Error('no metrics token')
      if (typeof collector.collectorSecretKey !== 'string') {
        throw new Error('no collector secret key')
      }
      if (!SECRET_KEY.test(collector.collectorSecretKey)) {
        throw new Error('the collector secret key is not valid')
      }
      return { ok: true, mode, blindPeers: ReadToken.decode(collector.readToken).blindPeers.length }
    } catch (err) {
      return { ok: false, mode, error: err.message }
    }
  }

  /** Gives the state again, such as for a window that opens later. */
  send() {
    if (this._closing) return

    const source = this._source
    if (source !== null && source.opened) {
      this.state.connected = source.connected
      this.state.writable = source.writable
    }
    this.onchange(this.state)
  }

  /**
   * Opens the totals database of a setup, in place of the one that is open.
   * The setups of several calls are opened one after another.
   *
   * @param {string} json - The setup, or null if there is none.
   * @returns {Promise<void>}
   */
  setup(json) {
    this._setting = this._setting
      .then(() => this._setup(json))
      .catch((err) => this._invalid(null, err.message))
    return this._setting
  }

  async _setup(json) {
    if (this._closing) return

    await this._closeSource()
    this._totals = new Totals()
    Object.assign(this.state, {
      setup: 'none',
      mode: null,
      error: null,
      connected: false,
      writable: false,
      revision: this.state.revision + 1, // the window drops what it shows
      summary: this._totals.summary()
    })

    let setup = null
    try {
      setup = JSON.parse(json)
    } catch {
      return this._invalid(null, 'not valid JSON')
    }
    if (setup === null) return this.send()

    const checked = MetricsState.check(setup)
    if (!checked.ok) return this._invalid(checked.mode, checked.error)

    let source = null
    try {
      source = this._open(setup)
    } catch (err) {
      return this._invalid(setup.mode, err.message)
    }

    this._source = source
    this.state.setup = 'ok'
    this.state.mode = setup.mode
    this.send() // before it is open: that can take a moment

    try {
      await source.ready()
      this._read() // the rows from the last run, before any connection
    } catch (err) {
      this.state.error = err.message
      this.send()
    }
  }

  _invalid(mode, error) {
    Object.assign(this.state, { setup: 'invalid', mode, error })
    this.send()
  }

  // The Collector of a setup. It says when the totals changed, and when it
  // has a connection or lost it. A collector that becomes a writer gets a
  // new row in the database, so that is a change of the totals too.
  _open(setup) {
    const readOnly = setup.mode === 'read'
    const { token, collectorSecretKey, readToken } = readOnly ? setup : setup.collector

    const collector = new Collector(this.store, {
      swarm: this.swarm,
      readOnly,
      readToken,
      ...(readOnly
        ? {}
        : {
            token,
            collectorSecretKey: b4a.from(collectorSecretKey, 'hex'),
            maxOutage: MAX_OUTAGE
          })
    })

    collector.on('update', () => this._read())
    collector.on('sample', () => this._readLater())
    collector.on('connect', () => this.send())
    collector.on('disconnect', () => this.send())
    return collector
  }

  async _closeSource() {
    const source = this._source
    if (source === null) return

    this._source = null
    try {
      await source.close()
    } catch {
      // It does not open again, so its error has no reader
    }
  }

  close() {
    this._closing = true
    clearTimeout(this._sampleTimer)
    return this._setting.then(() => this._closeSource())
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
   *   - 'installs': { after }, see lib/installs.js. Only in collect mode.
   *   - 'install': { install, range }, with the log key of the install.
   *     Only in collect mode.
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

    const source = this._source
    if (source === null || !source.opened) throw new Error('no database is open')
    // The database browser. A collector also has the rows about each install.
    const bees = source.readOnly ? [source.bee] : [source.bee, source.installs]

    if (type === 'list') {
      return await browse.list(bees, text(args.path), { after: args.after ?? null })
    }
    if (type === 'get') return await browse.get(bees, text(args.path))
    if (type === 'run') return await browse.run(bees, text(args.line))

    if (type === 'installs' || type === 'install') {
      if (source.readOnly) throw new Error('the dashboard does not collect')
      if (type === 'installs') return await installs.list(source.installs, args)
      return await installs.history(source, text(args.install), args)
    }
    throw new Error('unknown query: ' + type)
  }

  _answer(id, error, result) {
    if (this._closing) return
    this.onanswer(error === null ? { id, result } : { id, error })
  }

  // Reads the rows again after SAMPLE_WAIT, one time for all samples that
  // come in this time
  _readLater() {
    if (this._sampleTimer !== null || this._closing) return
    this._sampleTimer = setTimeout(() => {
      this._sampleTimer = null
      this._read()
    }, SAMPLE_WAIT)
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

      const source = this._source
      if (source === null) break
      const totals = this._totals

      let error = null
      try {
        // In collect mode, also the totals that wait for the count step of
        // this collector. It writes them when it is a writer.
        // Not the day that runs: it reads all sample rows of the day
        const running = ['5m', '1h']
        const pending = source.readOnly ? [] : await source.pending({ running })
        await totals.read(source.bee, pending)
      } catch (err) {
        error = err.message
      }
      if (this._source !== source) continue // a new setup came in the meantime

      if (error === null) {
        this.state.summary = totals.summary()
        this.state.revision++
      }
      this.state.error = error
      this.send()
    }

    this._reading = false
  }
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value) {
  if (typeof value !== 'string') throw new Error('not a valid path')
  return value
}
