// Gives the tests their own JWT secret and a database address, so they do not need
// a .env file. Import this before anything from src/: imports run in order, and
// dotenv never overwrites a value that is already set.
// (This file does not end in .test.js, so node --test does not run it as a test.)
process.env.JWT_SECRET = 'unit-test-secret';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/unit-tests-do-not-connect';
