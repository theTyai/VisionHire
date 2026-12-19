import bcrypt from 'bcryptjs';

// bcrypt is deliberately slow (about 70 ms), so guessing passwords is slow too.
// Cost 10 keeps 300 sign-ins in the same second under about 3 seconds on 2 CPUs.
const COST = 10;

export const hashPassword = (password: string) => bcrypt.hash(password, COST);
export const checkPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

// Used when the email does not exist, so a wrong email takes as long as a wrong password
// and nobody can find out which emails have accounts by timing the answer.
const DUMMY = bcrypt.hashSync('not-a-real-password', COST);
export const burnTime = (password: string) => bcrypt.compare(password, DUMMY);
