/** Keep navigation and optional marker phases correct on a slow renderer. */
import { targets } from './helpers/target'
import { chatScrollMatrixSuite } from './helpers/chatScrollMatrixSuite'

targets('desktop')
chatScrollMatrixSuite('wheel/medium/(text|finished-tool)$', undefined, 0, false, undefined, 6)
