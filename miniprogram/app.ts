import { startSeasonalEffects, stopSeasonalEffects } from './lib/seasonal-effects'
import { startChristmasDecor, stopChristmasDecor } from './lib/christmas-decor'
import { checkArtworkNetwork, watchArtworkNetwork } from './lib/artwork'

App({
  onLaunch() { watchArtworkNetwork() },
  onShow() { startSeasonalEffects(); startChristmasDecor(); checkArtworkNetwork() },
  onHide() { stopSeasonalEffects(); stopChristmasDecor() },
})
