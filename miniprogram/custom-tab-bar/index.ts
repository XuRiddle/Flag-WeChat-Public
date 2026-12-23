import { primaryTabs, skinStyle } from '../lib/skin'

Component({
  data: { tabs: primaryTabs, route: '', variables: skinStyle() },
  lifetimes: {
    attached() {
      const page = getCurrentPages().slice(-1)[0]
      if (page) this.setData({ route: page.route, variables: skinStyle() })
    },
  },
})
