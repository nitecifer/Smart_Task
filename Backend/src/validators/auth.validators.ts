// Zod schemas describe what valid input looks like.
// Never trust data coming from the browser — always validate it.
import { z } from "zod";

const newPassword = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be at most 72 characters")
  .regex(/[a-z]/, "Password must include one lowercase letter")
  .regex(/[A-Z]/, "Password must include one uppercase letter")
  .regex(/\d/, "Password must include one number");

export const signupSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
  email: z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email")),
  password: newPassword, // bcrypt only uses the first 72 bytes
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email")),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(20, "This reset link is invalid").max(200),
  password: newPassword,
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Enter your current password"),
  newPassword: newPassword,
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email")),
  password: z.string().min(1, "Password is required"),
});
