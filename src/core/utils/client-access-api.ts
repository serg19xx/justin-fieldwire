import { api } from './api'
import type { User } from '../stores/auth'

export interface ClientAccessRequestPayload {
  role: 'doctor' | 'pharmacist'
  email: string
  phone: string
  password: string
  verification_code: string
}

export interface ClientAccessSendCodePayload {
  role: 'doctor' | 'pharmacist'
  email: string
  phone: string
}

export interface ClientAccessRequestResult {
  success: boolean
  message: string
  token?: string
  user?: User
  expires_in?: number
}

function extractErrorMessage(err: unknown, fallback: string): string {
  const axiosErr = err as {
    response?: {
      status?: number
      data?: {
        message?: string
      }
    }
    message?: string
  }

  return (
    axiosErr.response?.data?.message ||
    axiosErr.message ||
    fallback
  )
}

export async function sendClientAccessCode(
  payload: ClientAccessSendCodePayload,
): Promise<ClientAccessRequestResult> {
  try {
    const res = await api.post('/api/v1/auth/request-client-access/send-code', {
      role: payload.role,
      email: payload.email.trim(),
      phone: payload.phone.trim(),
    })

    if (res.data?.status === 'success' || res.data?.error_code === 0) {
      return {
        success: true,
        message: res.data?.message || 'Verification code sent.',
        expires_in: res.data?.data?.expires_in,
      }
    }

    return {
      success: false,
      message: res.data?.message || 'Failed to send verification code.',
    }
  } catch (err: unknown) {
    return {
      success: false,
      message: extractErrorMessage(
        err,
        'Failed to send verification code. Please check your email and phone.',
      ),
    }
  }
}

export async function requestClientAccess(
  payload: ClientAccessRequestPayload,
): Promise<ClientAccessRequestResult> {
  try {
    const res = await api.post('/api/v1/auth/request-client-access', {
      role: payload.role,
      email: payload.email.trim(),
      phone: payload.phone.trim(),
      password: payload.password,
      verification_code: payload.verification_code.trim(),
    })

    if (res.data?.status === 'success' || res.data?.error_code === 0) {
      return {
        success: true,
        message: res.data?.message || 'Access granted successfully.',
        token: res.data?.data?.token,
        user: res.data?.data?.user,
      }
    }

    return {
      success: false,
      message: res.data?.message || 'Failed to verify account request.',
    }
  } catch (err: unknown) {
    return {
      success: false,
      message: extractErrorMessage(
        err,
        'Failed to request account access. Please check your credentials.',
      ),
    }
  }
}
