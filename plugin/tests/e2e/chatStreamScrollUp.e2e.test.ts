/** Full native-input regression matrix, including emulated phone touch input. */
import { targets } from './helpers/target'
import { releaseScrollMatrixSuite } from './helpers/chatScrollMatrixSuite'
import { scrollMatrixPartitions } from './helpers/chatScrollMatrixPartitions'

targets('desktop')
releaseScrollMatrixSuite(scrollMatrixPartitions[0])
