/** Native-input scroll regression matrix shard. */
import { targets } from './helpers/target'
import { releaseScrollMatrixSuite } from './helpers/chatScrollMatrixSuite'
import { scrollMatrixPartitions } from './helpers/chatScrollMatrixPartitions'

targets('desktop')
releaseScrollMatrixSuite(scrollMatrixPartitions[6])
