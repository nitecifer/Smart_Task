// Gives someone a role in one of their organizations, from the command line.
//
//   npm run set-role -- <email> <ROLE> ["Organization name"]
//
//   ROLE: ADMIN, TEAM_LEAD, EMPLOYEE (or MEMBER), USER (or VIEWER)
//   The organization name can be left out if the person is in only one.
//
// You rarely need this: whoever creates an organization is its Admin, and
// Admins change roles from the Members page. It's here for recovery, e.g.
// when an organization has lost its only Admin.
import { prisma } from "../lib/prisma.js";
import { ROLES, type Role } from "../types/user.types.js";

const SHOWN: Record<Role, string> = { ADMIN: "Admin", TEAM_LEAD: "Team Lead", MEMBER: "Employee", VIEWER: "User" };
const ALIASES: Record<string, Role> = { EMPLOYEE: "MEMBER", USER: "VIEWER", TEAMLEAD: "TEAM_LEAD", LEAD: "TEAM_LEAD" };

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main() {
  const [email, roleArg, orgName] = process.argv.slice(2);
  const wanted = roleArg?.toUpperCase().replace(/[\s-]/g, "_");
  const role = wanted ? (ALIASES[wanted.replace(/_/g, "")] ?? (wanted as Role)) : undefined;
  if (!email || !role || !ROLES.includes(role)) {
    fail('Usage: npm run set-role -- <email> <ADMIN | TEAM_LEAD | EMPLOYEE | USER> ["Organization name"]');
  }

  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    include: { orgMemberships: { include: { org: { select: { id: true, name: true } } } } },
  });
  if (!user) fail(`No account uses ${email}. Sign up first, then run this again.`);

  const memberships = user.orgMemberships;
  if (memberships.length === 0) {
    fail(`${user.email} isn't in any organization yet. They can create one in the app, or an Admin can invite them.`);
  }

  let target = memberships[0];
  if (orgName) {
    const match = memberships.find((m) => m.org.name.toLowerCase() === orgName.trim().toLowerCase());
    if (!match) fail(`${user.email} isn't in "${orgName}". Their organizations: ${memberships.map((m) => `"${m.org.name}"`).join(", ")}`);
    target = match;
  } else if (memberships.length > 1) {
    fail(`${user.email} is in several organizations; add one of these names: ${memberships.map((m) => `"${m.org.name}"`).join(", ")}`);
  }

  await prisma.orgMembership.update({ where: { id: target.id }, data: { role } });
  console.log(`${user.email} is now ${SHOWN[role]} (${role}) in "${target.org.name}".`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
