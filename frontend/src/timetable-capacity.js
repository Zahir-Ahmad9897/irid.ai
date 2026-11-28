const minutesFromClock = (value) => {
  const [hour, minute] = String(value).split(':').map(Number);
  return hour * 60 + minute;
};

const courseRoomType = (course) => course.deliveryType === 'lab' ? 'lab' : 'lecture';
const courseSessionHours = (course) => Number(course.sessionHours)
  || (courseRoomType(course) === 'lab' ? 3 : Number(course.creditHours) === 3 ? 1.5 : Number(course.creditHours));
const courseFrequency = (course) => Number(course.sessionsPerWeek)
  || (courseRoomType(course) === 'lecture' && Number(course.creditHours) === 3 ? 2 : 1);

export const calculateWeeklyCapacity = ({
  departments = [], courses = [], rooms = [], sections = [], organizationAdmin = false,
  dayStart = '08:00', dayEnd = '17:00', breakStart = '13:00', breakEnd = '14:00', workingDays = 5,
}) => {
  const morningMinutes = Math.max(0, minutesFromClock(breakStart) - minutesFromClock(dayStart));
  const afternoonMinutes = Math.max(0, minutesFromClock(dayEnd) - minutesFromClock(breakEnd));
  const lengths = { lecture: new Set(), lab: new Set() };
  const demand = new Map();

  courses.forEach((course) => {
    const type = courseRoomType(course);
    const sessionHours = courseSessionHours(course);
    const frequency = courseFrequency(course);
    if (!course.departmentId || !Number.isFinite(sessionHours) || sessionHours <= 0) return;
    lengths[type].add(sessionHours * 60);
    const assignedSections = course.sectionIds?.length
      ? course.sectionIds.length
      : Math.max(1, sections.filter((section) => !section.implicit
        && section.semesterId === course.activeSemesterId).length);
    const key = `${course.departmentId}:${type}`;
    demand.set(key, (demand.get(key) || 0) + sessionHours * frequency * assignedSections);
  });

  const roomWeeklyHours = (type) => {
    const durations = [...lengths[type]];
    if (!durations.length) return (morningMinutes + afternoonMinutes) * workingDays / 60;
    const usableMinutes = Math.min(...durations.map((duration) => (
      Math.floor(morningMinutes / duration) * duration
      + Math.floor(afternoonMinutes / duration) * duration
    )));
    return usableMinutes * workingDays / 60;
  };

  return departments.flatMap((department) => ['lecture', 'lab'].map((type) => {
    const required = demand.get(`${department.id}:${type}`) || 0;
    const accessible = rooms.filter((room) => (room.roomType || 'lecture') === type
      && (organizationAdmin || room.departmentId === department.id
        || (room.allowedDepartmentIds || []).includes(department.id)));
    const homeRooms = accessible.filter((room) => room.departmentId === department.id);
    const perRoom = roomWeeklyHours(type);
    const home = homeRooms.length * perRoom;
    const total = accessible.length * perRoom;
    return {
      departmentId: department.id,
      departmentName: department.name || department.code || department.id,
      type,
      required,
      home,
      borrowedAvailable: Math.max(0, total - home),
      total,
      shortage: Math.max(0, required - total),
      borrowedNeeded: Math.min(Math.max(0, required - home), Math.max(0, total - home)),
    };
  })).filter((row) => row.required > 0);
};
