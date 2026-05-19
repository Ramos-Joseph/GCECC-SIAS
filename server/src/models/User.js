const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    gc_id: { type: String, required: true, unique: true, trim: true },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    studentNumber: { type: String, required: true, unique: true, trim: true },
    department: { type: String, default: '' },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['student', 'admin'], default: 'student' },
    verifiedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

userSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    id: String(this._id),
    gc_id: this.gc_id,
    studentId: this.studentNumber,
    studentNumber: this.studentNumber,
    fullName: `${this.lastName}, ${this.firstName}`,
    firstName: this.firstName,
    lastName: this.lastName,
    department: this.department,
    role: this.role,
    email: `${this.studentNumber}@gordoncollege.edu.ph`,
  };
};

module.exports = mongoose.model('User', userSchema);
