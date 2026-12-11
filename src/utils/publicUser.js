// Builds the user object that the API sends back.
// Fields are copied one by one, so passwordHash can never be sent by mistake.

function numberOrNull(value) {
  if (value === undefined || value === null) {
    return null;
  }
  return value;
}

export function publicUser(user) {
  const skills = [];
  if (user.skills) {
    for (let i = 0; i < user.skills.length; i++) {
      skills.push(user.skills[i]);
    }
  }

  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    regNo: user.regNo || '',
    branch: user.branch || '',
    batch: numberOrNull(user.batch),
    cgpa: numberOrNull(user.cgpa),
    tenthPercent: numberOrNull(user.tenthPercent),
    twelfthPercent: numberOrNull(user.twelfthPercent),
    activeBacklogs: numberOrNull(user.activeBacklogs),
    skills: skills,
    createdAt: user.createdAt,
  };
}
