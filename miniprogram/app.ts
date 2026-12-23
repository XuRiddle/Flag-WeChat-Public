import { startSeasonalEffects, stopSeasonalEffects } from './lib/seasonal-effects'
import { startChristmasDecor, stopChristmasDecor } from './lib/christmas-decor'
import { checkArtworkNetwork, watchArtworkNetwork } from './lib/artwork'
import { setSkinVisible, systemThemeChanged } from './lib/skin'

App({
  onLaunch() { watchArtworkNetwork() },
  onShow() { setSkinVisible(true); startSeasonalEffects(); startChristmasDecor(); checkArtworkNetwork() },
  onThemeChange(event) { systemThemeChanged(event.theme) },
  onHide() { setSkinVisible(false); stopSeasonalEffects(); stopChristmasDecor() },
})
