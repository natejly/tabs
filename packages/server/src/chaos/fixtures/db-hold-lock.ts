// Chaos fixture: holds the write lock for argv[3] ms. argv: dataRoot ms.
import { openDb } from '../../db.js'

const db = openDb(process.argv[2]!)
db.exec('BEGIN IMMEDIATE')
console.log('locked')
setTimeout(() => { db.exec('COMMIT'); db.close() }, Number(process.argv[3]))
