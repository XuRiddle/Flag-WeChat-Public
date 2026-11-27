Component({
  properties: { loading: Boolean, error: String, empty: String },
  methods: { retry() { this.triggerEvent('retry') } },
})
