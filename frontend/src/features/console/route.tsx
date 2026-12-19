import type { FeatureRoute } from '../../lib/featureRoute';
import { ConsolePage } from './ConsolePage';

export const routes: FeatureRoute[] = [{ path: '/console', element: <ConsolePage /> }];
