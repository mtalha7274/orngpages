import { RunAppSeed } from './app-seed';
import { RunBuildLoop } from './build-loop';
import { RunCharging } from './charge';
import { RunChecks } from './checks';
import { RunContext } from './context';
import { RunDesignPack } from './design-pack';
import { RunFinish } from './finish';
import { RunMakeReal } from './make-real';
import { RunPlanning } from './plan';
import { RunRequirements } from './requirements';
import { RunRouting } from './route';
import { RunSampleMode } from './sample-mode';
import { RunSettling } from './settle';
import { RunStoreSetup } from './store-setup';
import { RunStreamer } from './stream';
import { RunUsage } from './usage';

/**
 * PRODUCT-REVIEW §2.1: the stages a run goes through, each its own provider, in the order a run uses them: route,
 * charge, plan (with the owner's requirements), the design pack and the store setup (EN11) or an app's sample mode (K2), the build loop (context
 * and stream), an app's sample data (J4), checks, the one finish pass (EN15), then the summary (pure, `summary.ts`) and settle. The runner
 * (`agent-runner.ts`) only orders them.
 */
export const RUN_STAGES = [
  RunUsage,
  RunRouting,
  RunCharging,
  RunRequirements,
  RunDesignPack,
  RunStoreSetup,
  RunSampleMode,
  RunAppSeed,
  RunMakeReal,
  RunPlanning,
  RunContext,
  RunStreamer,
  RunBuildLoop,
  RunChecks,
  RunFinish,
  RunSettling,
];
