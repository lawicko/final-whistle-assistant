import { DEBOUNCE_WAIT_MS_LATER } from '../core/utils.js'

/**
 * Creates an update skipper: a helper that prevents redundant re-processing
 * triggered by the DOM mutations the page processing itself performs.
 *
 * While a skippered action is running (and for DEBOUNCE_WAIT_MS_LATER after
 * it finishes), shouldSkip() returns true, so the page processor can bail out
 * early instead of re-running. The action's DOM changes are wrapped in
 * document.startViewTransition so they are applied as an animated change.
 *
 * A counter is used instead of a boolean so that overlapping actions
 * (e.g. two controls clicked in quick succession) cannot release the skip
 * window too early, and the counter is always released in a finally block
 * so an error inside the action cannot leave updates skipped permanently.
 *
 * @returns {{ shouldSkip: () => boolean, run: (action: () => Promise<void>) => Promise<void> }}
 */
export function createUpdateSkipper() {
    let activeCount = 0

    function shouldSkip() {
        return activeCount > 0
    }

    function run(action) {
        activeCount++
        let transition
        try {
            transition = document.startViewTransition(async () => {
                try {
                    await action()
                } finally {
                    setTimeout(() => {
                        activeCount--
                    }, DEBOUNCE_WAIT_MS_LATER)
                }
            })
        } catch (e) {
            activeCount--
            throw e
        }
        return transition.finished
    }

    return {
        shouldSkip,
        run
    }
}
