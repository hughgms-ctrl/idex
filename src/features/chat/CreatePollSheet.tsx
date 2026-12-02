import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import {
  POLL_MAX_OPTION,
  POLL_MAX_OPTIONS,
  POLL_MAX_QUESTION,
  POLL_MIN_OPTIONS,
  validatePollDraft,
} from '@/features/chat/polls'
import { chatKeys } from '@/features/chat/queries'
import { errorMessage } from '@/lib/errors'
import { supabase } from '@/lib/supabase'

export function CreatePollSheet({
  open,
  onOpenChange,
  conversationId,
  churchId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  conversationId: string
  churchId: string
}) {
  const queryClient = useQueryClient()
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState<string[]>(['', ''])
  // Igual ao WhatsApp: "Permitir várias respostas" começa ligado
  const [allowMultiple, setAllowMultiple] = useState(true)

  const reset = () => {
    setQuestion('')
    setOptions(['', ''])
    setAllowMultiple(true)
  }

  const create = useMutation({
    mutationFn: async () => {
      const check = validatePollDraft(question, options)
      if (!check.ok) throw new Error(check.error)
      const { data, error } = await supabase.rpc('create_chat_poll', {
        p_conversation_id: conversationId,
        p_question: check.question,
        p_options: check.options,
        p_allow_multiple: allowMultiple,
      })
      if (error) throw error
      return data
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.messages(conversationId) })
      void queryClient.invalidateQueries({ queryKey: chatKeys.polls(conversationId) })
      void queryClient.invalidateQueries({ queryKey: chatKeys.list(churchId) })
      reset()
      onOpenChange(false)
    },
    onError: (err) => toast.error(errorMessage(err, 'Não foi possível criar a enquete.')),
  })

  const validation = validatePollDraft(question, options)
  const hasDuplicateError = !validation.ok && validation.error.includes('Não repita')

  const updateOption = (index: number, value: string) => {
    setOptions((prev) => {
      const next = prev.map((item, i) => (i === index ? value : item))
      // Igual ao WhatsApp: ao digitar na última opção, abre mais uma embaixo (até 12)
      if (index === next.length - 1 && value.trim() && next.length < POLL_MAX_OPTIONS) {
        next.push('')
      }
      return next
    })
  }

  const removeOption = (index: number) => {
    if (options.length <= POLL_MIN_OPTIONS) return
    setOptions((prev) => prev.filter((_, i) => i !== index))
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!create.isPending) onOpenChange(next)
      }}
    >
      <SheetContent
        side="bottom"
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="max-h-[90dvh] rounded-t-3xl pb-[max(1rem,env(safe-area-inset-bottom))] md:bottom-6 md:mx-auto md:max-w-lg md:rounded-3xl md:border"
      >
        <SheetHeader className="pb-0">
          <SheetTitle className="font-display text-xl">Criar enquete</SheetTitle>
          <SheetDescription>Faça uma pergunta para os participantes votarem.</SheetDescription>
        </SheetHeader>

        <form
          className="flex flex-col gap-4 overflow-y-auto px-4 pb-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!validation.ok) {
              toast.error(validation.error)
              return
            }
            create.mutate()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="poll-question">Pergunta</Label>
            <Input
              id="poll-question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={POLL_MAX_QUESTION}
              placeholder="Faça uma pergunta"
              disabled={create.isPending}
            />
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <Label>Opções</Label>
              <span className="text-muted-foreground text-xs">Até {POLL_MAX_OPTIONS} opções</span>
            </div>
            <div className="flex flex-col gap-2">
              {options.map((opt, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    value={opt}
                    onChange={(e) => updateOption(index, e.target.value)}
                    maxLength={POLL_MAX_OPTION}
                    placeholder={index < 2 ? `+ Adicionar` : `+ Adicionar (opcional)`}
                    aria-label={`Opção ${index + 1}`}
                    disabled={create.isPending}
                  />
                  {options.length > POLL_MIN_OPTIONS &&
                    (opt.trim() || index < options.length - 1) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="shrink-0"
                        disabled={create.isPending}
                        onClick={() => removeOption(index)}
                        aria-label={`Remover opção ${index + 1}`}
                      >
                        <X className="size-4" />
                      </Button>
                    )}
                </div>
              ))}
            </div>
            {hasDuplicateError && <p className="text-destructive text-xs">{validation.error}</p>}
          </div>

          <div className="bg-secondary/50 flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-3">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="poll-multiple" className="cursor-pointer text-sm font-medium">
                Permitir várias respostas
              </Label>
              <span className="text-muted-foreground text-xs">
                Desative para aceitar apenas uma opção por pessoa.
              </span>
            </div>
            <Switch
              id="poll-multiple"
              checked={allowMultiple}
              onCheckedChange={setAllowMultiple}
              disabled={create.isPending}
            />
          </div>

          <Button type="submit" disabled={!validation.ok || create.isPending} className="w-full">
            {create.isPending ? 'Enviando enquete…' : 'Enviar enquete'}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}
