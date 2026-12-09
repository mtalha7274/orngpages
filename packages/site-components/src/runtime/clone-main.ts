// CLONE-ORIGINAL-PLAN CO5: a cloned site's own replay, inlined after the main script only on pages that use it
// (`data-oc-*`), so other sites don't carry it.
import { enhanceCloneForms, enhanceCloneStates } from './clone';

enhanceCloneStates();
enhanceCloneForms();
