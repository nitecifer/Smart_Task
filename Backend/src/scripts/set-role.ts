// Gives an existing account a role from the command line.
// Signup always creates Members, so this is how you make the first Admin:
//
//   npm run set-role -- you@example.com ADMIN
//
// After that, the Admin can change everyone else's role from the app.
import { prisma } from "../lib/prisma.js";
import { ROLES, type Role } from "../types/user.types.js";

async function main() {
  const [email, roleArg] = process.argv.slice(2);
  const role = roleArg?.toUpperCase() as Role | undefined;

  if (!email || !role || !ROLES.includes(role)) {
    console.error(`Usage: npm run set-role -- <email> <${ROLES.join("|")}>`);
    process.exit(1);
  }

  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user) {
    console.error(`No account uses ${email}. Sign up first, then run this again.`);
    process.exit(1);
  }

  await prisma.user.update({ where: { id: user.id }, data: { role } });
  console.log(`${user.email} is now ${role}.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
