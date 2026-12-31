/**
 * Tell Zod, before the Apps client builds its schemas, not to compile
 * validators: the probe for that calls `Function('')`, which a view's policy
 * blocks and a host reports as a violation. Imported first by `apps-client.js`;
 * see the comment there on why the order matters.
 */

import { config } from 'zod/v4'

config({ jitless: true })
