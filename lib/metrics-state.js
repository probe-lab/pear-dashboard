// What the window shows about one totals database, kept up to date: the
// connection and the numbers of the chart. The worker sends each new state to
// the window.
const Reader = require('pear-metrics-collector/lib/reader')
const dhtRequests = require('./dht-requests')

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
   */
  constructor(store, { dht, onchange }) {
    this.store = store
    this.dht = dht
    this.onchange = onchange

    // `token` is 'none', 'invalid' or 'ok'. `newest` and `points` are what
    // lib/dht-requests.js returns.
    this.state = { token: 'none', error: null, connected: false, newest: null, points: [] }

    // The totals database. Today a reader opens it with a read token. The
    // rest of this class only needs its rows and an event when they change.
    this._totals = null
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
    if (this._totals !== null || this._closing) return
    if (token === '') return this.send()

    try {
      this._totals = new Reader(this.store, { dht: this.dht, token })
    } catch (err) {
      this.state.token = 'invalid'
      this.state.error = err.message
      return this.send()
    }

    this.state.token = 'ok'
    this.state.error = null
    this._totals.on('update', () => this._read())
    this._totals.on('connect', () => this._connected(true))
    this._totals.on('disconnect', () => this._connected(false))

    try {
      await this._totals.ready()
      this._read() // the rows from the last run, before any connection
    } catch (err) {
      this.state.error = err.message
      this.send()
    }
  }

  async close() {
    this._closing = true
    if (this._totals !== null) await this._totals.close()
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
        Object.assign(this.state, await dhtRequests(this._totals.bee))
        this.state.error = null
      } catch (err) {
        this.state.error = err.message
      }
      this.send()
    }

    this._reading = false
  }
}
