// What run.sh starts the tests with (see integration-tests/stack.sh).
export function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} must be set: run the tests with e2e/run.sh`)
  return value
}

// The team member run.sh creates when it starts the server (see integration-tests/stack.sh).
export const admin = {
  email: required('ADMIN_EMAIL'),
  password: required('ADMIN_PASSWORD'),
}

// Another team member run.sh creates, whom the seed assigns some of its sessions to.
export const colleague = required('COLLEAGUE_EMAIL')

// A staff member and a resident, whom run.sh creates with the team member's password, and global-setup.ts gives their
// roles.
export const staff = { email: required('STAFF_EMAIL'), password: admin.password }
export const resident = { email: required('RESIDENT_EMAIL'), password: admin.password }
