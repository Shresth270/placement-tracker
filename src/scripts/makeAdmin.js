// Makes an existing user an admin, or turns an admin back into a student.
// The user must sign up on the app first.
//
//   npm run make-admin -- someone@vitstudent.ac.in
//   npm run make-admin -- someone@vitstudent.ac.in --remove
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';

function printUsage() {
  console.log('Usage:  npm run make-admin -- someone@vitstudent.ac.in');
  console.log('        npm run make-admin -- someone@vitstudent.ac.in --remove');
}

async function main() {
  const args = process.argv.slice(2);
  let email = '';
  let remove = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--remove') {
      remove = true;
    } else {
      email = args[i].trim().toLowerCase();
    }
  }

  if (email === '') {
    printUsage();
    process.exitCode = 1;
    return;
  }

  let newRole = 'admin';
  if (remove) {
    newRole = 'student';
  }

  await connectDB();
  try {
    const user = await User.findOne({ email: email });
    if (!user) {
      console.log('No user with email ' + email + '. Sign up on the app first, then run this again.');
      process.exitCode = 1;
      return;
    }

    if (user.role === newRole) {
      console.log(email + ' is already ' + newRole + '. Nothing changed.');
      return;
    }

    const oldRole = user.role;
    user.role = newRole;
    await user.save();
    console.log(email + ': ' + oldRole + ' -> ' + newRole);
  } finally {
    // Close the connection so the script can exit by itself
    await mongoose.disconnect();
  }
}

try {
  await main();
} catch (err) {
  console.error('make-admin failed:', err.message);
  process.exitCode = 1;
}
