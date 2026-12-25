"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isEmail = void 0;
exports.validateProfile = validateProfile;
exports.validateRegister = validateRegister;
/** Validation rules for profile and auth forms (ported from lib/profile.ts + AuthForm). Returns error codes only. */
const format_1 = require("../utils/format");
function validateProfile(input, now = new Date()) {
    const errors = {};
    const name = input.full_name.trim();
    if (name.length < 2 || name.length > 100)
        errors.full_name = 'NAME_LENGTH';
    if (input.phone && !/^0\d{9}$/.test(input.phone.trim()))
        errors.phone = 'PHONE_FORMAT';
    const dob = input.date_of_birth;
    if (dob && (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || dob < '1900-01-01' || dob > (0, format_1.clinicDate)(now))) {
        errors.date_of_birth = 'DOB_INVALID';
    }
    if (!['', 'male', 'female', 'other'].includes(input.gender))
        errors.gender = 'GENDER_INVALID';
    if (input.address.length > 500)
        errors.address = 'ADDRESS_LENGTH';
    return errors;
}
/** Same rules as the web register form: name 2–100, phone 0xxxxxxxxx, password ≥ 12 chars. */
function validateRegister(input) {
    const errors = {};
    const name = input.fullName.trim();
    if (name.length < 2 || name.length > 100)
        errors.fullName = 'NAME_LENGTH';
    if (!/^0\d{9}$/.test(input.phone))
        errors.phone = 'PHONE_REQUIRED_FORMAT';
    if (!(0, exports.isEmail)(input.email))
        errors.email = 'EMAIL_FORMAT';
    if (input.password.length < 12 || input.password.length > 128)
        errors.password = 'PASSWORD_LENGTH';
    if (input.confirmPassword !== input.password)
        errors.confirmPassword = 'PASSWORD_MISMATCH';
    if (!input.agree)
        errors.agree = 'AGREE_REQUIRED';
    return errors;
}
const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
exports.isEmail = isEmail;
